// Run after building the API and starting test/compose.yml. Never uses the developer DB.
const { fork, execFileSync } = require('node:child_process');
const { once } = require('node:events');
const { randomUUID } = require('node:crypto');
const { createServer } = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { verify } = require('../mock-receiver/server.cjs');

const schema = 'bench_' + randomUUID().replaceAll('-', '');
Object.assign(process.env, {
  NODE_ENV: 'test', DATABASE_URL: 'postgresql://hookrelay:hookrelay@127.0.0.1:55432/' + schema,
  REDIS_URL: 'redis://127.0.0.1:56379/14', JWT_SECRET: randomUUID(), ALLOW_INSECURE_HTTP_ENDPOINTS: 'false',
  QUEUE_PREFIX: schema, WEBHOOK_TIMEOUT_MS: '5000',
});
const { NestFactory } = require('@nestjs/core');
const { PrismaClient } = require('@prisma/client');
const { AppModule } = require('../../dist/app.module');
const { setupApi } = require('../../dist/common/setup-api');
const { ApiKeysService } = require('../../dist/modules/api-keys/api-keys.service');

async function until(fn, description) {
  const end = Date.now() + 150000;
  do { if (await fn()) return; await delay(100); } while (Date.now() < end);
  throw Error('Timed out: ' + description);
}

async function main() {
  const admin = new PrismaClient({ datasourceUrl: 'postgresql://hookrelay:hookrelay@127.0.0.1:55432/hookrelay_test' });
  await admin.$executeRawUnsafe('CREATE DATABASE "' + schema + '"');
  const db = new PrismaClient();
  const workers = [];
  const secret = randomUUID();
  const receipts = new Map();
  const inFlight = new Set();
  let overlaps = 0;
  const receiver = createServer(async (req, res) => {
    const bytes = [];
    for await (const chunk of req) bytes.push(chunk);
    if (!verify(secret, req.headers, Buffer.concat(bytes))) return res.writeHead(401).end();
    const id = req.headers['x-webhook-id'];
    if (inFlight.has(id)) overlaps++;
    inFlight.add(id);
    res.once('close', () => inFlight.delete(id));
    const previous = receipts.get(id);
    if (!previous) receipts.set(id, Date.now());
    // Hold the very first response until its worker process is killed.
    if (receipts.size === 1 && !previous) return;
    res.writeHead(204).end();
  });
  let app;
  async function startWorker() {
    const child = fork(path.join(__dirname, 'worker.cjs'), [], { stdio: ['ignore','ignore','inherit','ipc'] });
    workers.push(child);
    let ready = false;
    child.on('message', message => { if (message === 'ready') ready = true; });
    await until(() => {
      if (child.exitCode !== null || child.signalCode) throw Error('Worker exited before startup');
      return ready;
    }, 'worker ready');
  }
  try {
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'migrate', 'deploy'], { stdio: 'inherit' });
    receiver.listen(0, '127.0.0.1');
    await once(receiver, 'listening');
    process.env.TEST_RECEIVER = 'http://127.0.0.1:' + receiver.address().port + '/ok';
    const user = await db.user.create({ data: { email: schema + '@example.test', passwordHash: 'unused' } });
    await db.endpoint.create({ data: { userId: user.id, url: process.env.TEST_RECEIVER, signingSecret: secret, eventTypes: ['*'] } });
    app = await NestFactory.create(AppModule, { logger: false, bodyParser: false });
    setupApi(app);
    await app.listen(0, '127.0.0.1');
    const url = await app.getUrl();
    const { key } = await app.get(ApiKeysService).create(user.id, {});
    async function ingest(i) {
      const res = await fetch(url + '/api/v1/events', { method: 'POST', headers: { Authorization: 'Bearer ' + key,
        'Content-Type': 'application/json' }, body: JSON.stringify({ type: 'bench.event', payload: { i } }) });
      assert.equal(res.status, 202);
      await res.json();
    }
    await startWorker();
    await ingest(0);
    await until(() => receipts.size === 1, 'first in-flight send');
    const exited = once(workers[0], 'exit');
    workers[0].kill('SIGKILL');
    await exited;
    await Promise.all([startWorker(), startWorker(), startWorker()]);
    const start = Date.now();
    let next = 1;
    await Promise.all(Array.from({ length: 10 }, async () => {
      while (next < 1000) await ingest(next++);
    }));
    const ingestMs = Date.now() - start;
    await until(() => receipts.size === 1000, 'every receiver contacted');
    const firstSendMs = Math.max(...receipts.values()) - start;
    await until(async () => await db.delivery.count({ where: { status: 'SUCCEEDED' } }) === 1000, 'crash recovery');
    const rows = await db.delivery.findMany({ select: { id: true, createdAt: true, attemptCount: true } });
    assert.equal(rows.length, 1000);
    assert.equal(rows.filter(row => row.attemptCount > 1).length, 1);
    assert.equal(overlaps, 0);
    const latency = rows.map(row => receipts.get(row.id) - Number(row.createdAt)).sort((a,b) => a-b);
    console.log(JSON.stringify({ deliveries: rows.length, workersAfterKill: 3, simultaneousDuplicates: overlaps,
      ingestPerSecond: Math.round(999000 / ingestMs), firstReceiptsPerSecond: Math.round(999000 / firstSendMs),
      firstReceiptP50Ms: latency[499], firstReceiptP95Ms: latency[949], recoveryRunMs: Date.now() - start }));
  } finally {
    for (const worker of workers) if (worker.exitCode === null && !worker.signalCode) {
      const exited = once(worker, 'exit'); worker.kill('SIGKILL'); await exited;
    }
    receiver.closeAllConnections(); receiver.close();
    await app?.close();
    await db.$disconnect();
    // Only the disposable database created by this run is removed.
    await admin.$executeRawUnsafe('DROP DATABASE "' + schema + '"');
    await admin.$disconnect();
    const redis = new (require('ioredis'))(process.env.REDIS_URL);
    for await (const keys of redis.scanStream({ match: schema + ':*' })) if (keys.length) await redis.del(...keys);
    await redis.quit();
  }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });
