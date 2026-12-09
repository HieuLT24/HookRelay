import 'reflect-metadata';
import { createHmac, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { setTimeout as delay } from 'node:timers/promises';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import { DeliveryEngineModule } from '../src/infrastructure/delivery-engine/delivery-engine.module';
import { DeliveriesService } from '../src/modules/deliveries/deliveries.service';
import { DeliveryStore } from '../src/infrastructure/delivery-engine/delivery-store';
import { DeliveryDispatcher } from '../src/infrastructure/queue/delivery-dispatcher';
import { EndpointUrlValidationService } from '../src/modules/endpoints/endpoint-url-validation.service';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Durable delivery engine', () => {
  const prisma = new PrismaService();
  const config = new ConfigService({ WEBHOOK_TIMEOUT_MS: 1000, WEBHOOK_MAX_RETRIES: 1 });
  const store = new DeliveryStore(prisma, config);
  const userId = randomUUID();
  let endpointId: string;

  async function createDelivery() {
    const event = await prisma.event.create({ data: { userId, type: 'order.paid', payload: { orderId: 42 } } });
    return prisma.delivery.create({ data: { eventId: event.id, endpointId } });
  }

  function readDelivery(id: string) {
    return prisma.delivery.findUniqueOrThrow({
      where: { id },
      include: { attempts: { orderBy: { attemptNumber: 'asc' } } },
    });
  }

  beforeAll(async () => {
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.com`, passwordHash: 'unused' } });
  });

  beforeEach(async () => {
    const endpoint = await prisma.endpoint.create({
      data: { userId, url: 'https://receiver.invalid/webhook', eventTypes: ['*'], signingSecret: 'test-only-secret' },
    });
    endpointId = endpoint.id;
  });

  afterAll(async () => {
    try {
      await prisma.delivery.deleteMany({ where: { event: { userId } } });
      await prisma.user.deleteMany({ where: { id: userId } });
    } finally {
      await prisma.$disconnect();
    }
  });

  it('allows one claim across concurrent consumers and fences a stale completion after recovery', async () => {
    const { id } = await createDelivery();
    expect(await store.dueIds()).toContain(id);
    const claims = await Promise.all(Array.from({ length: 12 }, () => store.claim(id)));
    expect(claims.filter(Boolean)).toHaveLength(1);
    expect(await store.dueIds()).not.toContain(id);
    expect(await readDelivery(id)).toMatchObject({
      status: 'IN_FLIGHT', attemptCount: 1, attempts: [{ attemptNumber: 1 }],
    });

    // Simulate losing the worker after it has claimed, but before recording the response.
    await prisma.delivery.update({ where: { id }, data: { lockedUntil: new Date(0) } });
    expect(await store.dueIds()).toContain(id);
    expect(await store.claim(id)).toMatchObject({ id, attemptNumber: 2 });
    await store.finish(id, 1, { statusCode: 200, error: null });
    expect(await readDelivery(id)).toMatchObject({
      status: 'IN_FLIGHT', attemptCount: 2, attempts: [{ attemptNumber: 1, error: 'lease_expired' }, { attemptNumber: 2 }],
    });
    await store.finish(id, 2, { statusCode: 204, error: null });
    expect(await readDelivery(id)).toMatchObject({
      status: 'SUCCEEDED', lockedUntil: null, lastStatusCode: 204,
      attempts: [{ attemptNumber: 1, error: 'lease_expired' }, { attemptNumber: 2, statusCode: 204 }],
    });
    expect(await store.claim(id)).toBeNull();
  });

  it('delays retries and stops at the configured additional retry budget', async () => {
    const { id } = await createDelivery();
    expect(await store.claim(id)).toMatchObject({ id, attemptNumber: 1 });
    const beforeFinish = Date.now();
    await store.finish(id, 1, { statusCode: 503, error: 'http_error' });
    const failedAttempt = await readDelivery(id);
    expect(failedAttempt).toMatchObject({ status: 'RETRYING', lockedUntil: null, lastStatusCode: 503 });
    expect(failedAttempt.nextAttemptAt.getTime()).toBeGreaterThan(beforeFinish);
    // Time travel in the database instead of racing the retry timer on slower machines.
    await prisma.delivery.update({ where: { id }, data: { nextAttemptAt: new Date(Date.now() + 60_000) } });
    expect(await store.claim(id)).toBeNull();
    expect(await store.dueIds()).not.toContain(id);
    await prisma.delivery.update({ where: { id }, data: { nextAttemptAt: new Date(0) } });
    expect(await store.dueIds()).toContain(id);
    expect(await store.claim(id)).toMatchObject({ attemptNumber: 2 });
    await store.finish(id, 2, { statusCode: null, error: 'timeout' });
    expect(await readDelivery(id)).toMatchObject({
      status: 'FAILED', attemptCount: 2, attempts: [{ statusCode: 503 }, { error: 'timeout' }],
    });
    expect(await store.claim(id)).toBeNull();
  });

  it('starts a fresh retry budget on replay, keeps history and respects the receiver delay', async () => {
    const { id } = await createDelivery();
    await prisma.delivery.update({ where: {id}, data: {cycleStart: 9, attemptCount: 9} });
    expect(await store.claim(id)).toMatchObject({ attemptNumber: 10 });
    const start = Date.now();
    await store.finish(id, 10, { statusCode: 429, error: 'busy', retryAfterMs: 7000, responseSnippet: 'later' });
    const result = await readDelivery(id);
    expect(result.status).toBe('RETRYING');
    expect(+result.nextAttemptAt).toBeGreaterThanOrEqual(start + 6900);
    expect(result.attempts[0].responseSnippet).toBe('later');
  });

  it('spaces sends to a rate-limited receiver without consuming an attempt', async () => {
    const limited = new DeliveryStore(prisma, new ConfigService({ WEBHOOK_TIMEOUT_MS: 1000, WEBHOOK_MAX_RETRIES: 1, ENDPOINT_PER_SECOND: 1 }));
    const a = await createDelivery();
    const b = await createDelivery();
    expect(await limited.claim(a.id)).toBeTruthy();
    expect(await limited.claim(b.id)).toBeNull();
    expect((await readDelivery(b.id)).attemptCount).toBe(0);
    await prisma.endpoint.update({ where: {id: endpointId}, data: {nextSendAt: new Date(0)} });
    expect(await limited.claim(b.id)).toBeTruthy();
  });

  it('limits concurrent sends and resumes a tripped breaker only after a successful probe', async () => {
    const guarded = new DeliveryStore(prisma, new ConfigService({ WEBHOOK_TIMEOUT_MS: 1000, WEBHOOK_MAX_RETRIES: 2,
      ENDPOINT_CONCURRENCY: 1, BREAKER_FAILURES: 1 }));
    const a = await createDelivery();
    const b = await createDelivery();
    expect(await guarded.claim(a.id)).toBeTruthy();
    expect(await guarded.claim(b.id)).toBeNull();
    await guarded.finish(a.id, 1, { statusCode: 503, error: 'unavailable' });
    expect(await guarded.claim(b.id)).toBeNull();
    await prisma.endpoint.update({ where: {id: endpointId}, data: {nextProbeAt: new Date(0)} });
    const probe = await guarded.claimProbe();
    expect(probe.id).toBe(endpointId);
    await guarded.resumeProbe(endpointId, probe.url, probe.lease);
    expect(await guarded.claim(b.id)).toBeTruthy();
  });

  it('does not create a third attempt when the last lease expires', async () => {
    const { id } = await createDelivery();
    await store.claim(id);
    await prisma.delivery.update({ where: { id }, data: { lockedUntil: new Date(0) } });
    await store.claim(id);
    await prisma.delivery.update({ where: { id }, data: { lockedUntil: new Date(0) } });
    expect(await store.claim(id)).toBeNull();
    expect(await readDelivery(id)).toMatchObject({
      status: 'FAILED', lockedUntil: null,
      attempts: [{ attemptNumber: 1, error: 'lease_expired' }, { attemptNumber: 2, error: 'lease_expired' }],
    });
    expect(await store.dueIds()).not.toContain(id);
  });

  it('leaves paused deliveries pending until resumed and never sends to deleted endpoints', async () => {
    const { id } = await createDelivery();
    await prisma.endpoint.update({ where: { id: endpointId }, data: { status: 'PAUSED' } });
    expect(await store.claim(id)).toBeNull();
    expect(await readDelivery(id)).toMatchObject({ status: 'PENDING', attempts: [] });
    await prisma.endpoint.update({ where: { id: endpointId }, data: { status: 'ACTIVE' } });
    expect(await store.claim(id)).toMatchObject({ attemptNumber: 1 });
    const deleted = await createDelivery();
    await prisma.endpoint.update({ where: { id: endpointId }, data: { deletedAt: new Date() } });
    expect(await store.claim(deleted.id)).toBeNull();
    expect(await readDelivery(deleted.id)).toMatchObject({ status: 'FAILED', attempts: [] });
  });

  it('sweeps a committed row via Redis, retries a 503, and sends signed HTTP with a stable ID', async () => {
    const { id } = await createDelivery();
    const received: { id?: string | string[]; signature?: string | string[]; timestamp?: string | string[]; body: string }[] = [];
    const receiver = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        received.push({
          id: request.headers['x-webhook-id'], signature: request.headers['x-webhook-signature'],
          timestamp: request.headers['x-webhook-timestamp'], body: Buffer.concat(chunks).toString(),
        });
        response.writeHead(received.length === 1 ? 503 : 204).end();
      });
    });
    let port: number;
    const allowed = new Set([id]);
    const redisUrl = new URL(process.env.REDIS_URL!);
    redisUrl.pathname = '/15'; // Dedicated worker test queue, independent of the baseline Redis DB.
    const worker = await Test.createTestingModule({ imports: [DeliveryEngineModule] })
      .overrideProvider(ConfigService)
      .useValue(new ConfigService({ REDIS_URL: redisUrl.toString(), WEBHOOK_TIMEOUT_MS: 1000, WEBHOOK_MAX_RETRIES: 1 }))
      // Only this test may connect to loopback. Keep production validation rules intact.
      .overrideProvider(EndpointUrlValidationService)
      .useValue({ validate: () => ({
        url: `http://receiver.invalid:${port}/hook`,
        addresses: [{ address: '127.0.0.1', family: 4 }],
      }) })
      .compile();
    try {
      await new Promise<void>((resolve) => receiver.listen(0, '127.0.0.1', resolve));
      port = (receiver.address() as AddressInfo).port;
      const workerStore = worker.get(DeliveryStore);
      const dueIds = workerStore.dueIds.bind(workerStore);
      jest.spyOn(workerStore, 'dueIds').mockImplementation(async () => (await dueIds()).filter((due) => allowed.has(due)));
      await worker.init();
      worker.get(DeliveryDispatcher).start();
      const deadline = Date.now() + 12_000;
      let delivery = await readDelivery(id);
      while (delivery.status !== 'SUCCEEDED' && Date.now() < deadline) {
        await delay(100);
        delivery = await readDelivery(id);
      }
      expect(delivery).toMatchObject({ status: 'SUCCEEDED', attempts: [{ statusCode: 503 }, { statusCode: 204 }] });
      expect(received).toHaveLength(2);
      for (const request of received) {
        expect(request.id).toBe(id);
        expect(request.timestamp).toMatch(/^\d+$/);
        expect(request.signature).toBe('v1=' + createHmac('sha256', 'test-only-secret')
          .update(id + '.' + request.timestamp + '.' + request.body).digest('hex'));
      }
      expect(received[1].body).toBe(received[0].body);

      // A real connection refusal exhausts this delivery; manual replay after
      // restart must keep the two failures and append the successful third attempt.
      await new Promise<void>(resolve => receiver.close(() => resolve()));
      const offline = await createDelivery();
      allowed.add(offline.id);
      async function waitFor(status: string) {
        const timeout = Date.now() + 12000;
        let row = await readDelivery(offline.id);
        while (row.status !== status && Date.now() < timeout) { await delay(100); row = await readDelivery(offline.id); }
        expect(row.status).toBe(status);
        return row;
      }
      expect((await waitFor('FAILED')).attemptCount).toBe(2);
      await new Promise<void>(resolve => receiver.listen(port, '127.0.0.1', resolve));
      await new DeliveriesService(prisma).replay(userId, offline.id);
      const recovered = await waitFor('SUCCEEDED');
      expect(recovered.attempts.map(attempt => attempt.statusCode)).toEqual([null, null, 204]);
    } finally {
      await worker.close();
      await new Promise<void>((resolve) => receiver.close(() => resolve()));
    }
  });
});
