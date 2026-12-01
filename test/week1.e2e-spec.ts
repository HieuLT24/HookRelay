import 'reflect-metadata';
import { randomUUID, createHash } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import Redis from 'ioredis';
import request from 'supertest';
import * as argon2 from 'argon2';
import { AppModule } from '../src/app.module';
import { setupApi } from '../src/common/setup-api';
import { PrismaService } from '../src/prisma/prisma.service';
import { EndpointUrlValidationService } from '../src/modules/endpoints/endpoint-url-validation.service';

describe('Week one API with real PostgreSQL and Redis', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let redis: Redis;
  let jwt: JwtService;
  let passwordHash: string;
  let owner: { id: string; token: string };
  let stranger: { id: string; token: string };
  const users: string[] = [];
  const password = 'correct-horse-battery';
  const publicUrl = 'https://8.8.8.8/webhooks';

  async function tenant() {
    const user = await prisma.user.create({ data: { email: `${randomUUID()}@example.com`, passwordHash } });
    users.push(user.id);
    return { id: user.id, token: await jwt.signAsync({ sub: user.id, email: user.email }) };
  }

  const auth = (token: string) => `Bearer ${token}`;
  const post = (path: string, token: string) => request(app.getHttpServer()).post(`/api/v1${path}`).set('Authorization', auth(token));
  const get = (path: string, token: string) => request(app.getHttpServer()).get(`/api/v1${path}`).set('Authorization', auth(token));
  const patch = (path: string, token: string) => request(app.getHttpServer()).patch(`/api/v1${path}`).set('Authorization', auth(token));
  const remove = (path: string, token: string) => request(app.getHttpServer()).delete(`/api/v1${path}`).set('Authorization', auth(token));
  async function key(tenantToken = owner.token) {
    const response = await post('/api-keys', tenantToken).send({ name: 'integration' }).expect(201);
    return response.body as { key: string; id: string };
  }
  async function endpoint(extra: Record<string, unknown> = {}, tenantToken = owner.token) {
    const response = await post('/endpoints', tenantToken).send({ url: publicUrl, eventTypes: ['order.paid'], ...extra }).expect(201);
    return response.body as { id: string; signingSecret: string; url: string };
  }

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ bodyParser: false, logger: false });
    setupApi(app);
    await app.init();
    prisma = app.get(PrismaService);
    jwt = app.get(JwtService);
    redis = new Redis(process.env.REDIS_URL!, { maxRetriesPerRequest: 1, retryStrategy: () => null });
    await expect(redis.ping()).resolves.toBe('PONG');
    passwordHash = await argon2.hash(password);
  });

  beforeEach(async () => {
    owner = await tenant();
    stranger = await tenant();
  });

  afterAll(async () => {
    if (prisma) {
      await prisma.delivery.deleteMany({ where: { event: { userId: { in: users } } } });
      await prisma.user.deleteMany({ where: { id: { in: users } } });
    }
    if (redis?.status === 'ready') await redis.quit();
    else if (redis && redis.status !== 'end') redis.disconnect();
    await app?.close();
  });

  it('registers normalized email, stores Argon2 only, logs in and isolates /me', async () => {
    const email = `Register-${randomUUID()}@Example.com`;
    const response = await request(app.getHttpServer()).post('/api/v1/auth/register').send({ email, password }).expect(201);
    users.push(response.body.id);
    expect(response.body.email).toBe(email.toLowerCase());
    expect(response.body.passwordHash).toBeUndefined();
    const stored = await prisma.user.findUniqueOrThrow({ where: { id: response.body.id } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$/);
    await expect(argon2.verify(stored.passwordHash, password)).resolves.toBe(true);
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({ email: email.toLowerCase(), password }).expect(409);
    const login = await request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password }).expect(201);
    expect(login.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 3600 });
    expect(login.body.refreshToken).toBeUndefined();
    await get('/auth/me', login.body.accessToken).expect(200).expect(({ body }) => expect(body.id).toBe(stored.id));
    const claims = jwt.decode(login.body.accessToken);
    expect(claims.exp - claims.iat).toBe(3600);
    await get('/auth/me', await jwt.signAsync({ sub: randomUUID() })).expect(401);
    await get('/auth/me', await jwt.signAsync({ sub: 'not-a-uuid' })).expect(401);
    await get('/auth/me', await jwt.signAsync({ sub: owner.id }, { expiresIn: -1 })).expect(401);
    await get('/auth/me', 'invalid').expect(401);
    await request(app.getHttpServer()).post('/api/v1/auth/register').send({ email: 'bad', password: 'short' }).expect(400);
  });

  it('uses generic login failures and throttles repeated failures', async () => {
    const existing = await prisma.user.findUniqueOrThrow({ where: { id: owner.id } });
    const login = (email: string) => request(app.getHttpServer()).post('/api/v1/auth/login').send({ email, password: 'wrong-password' });
    const unknown = await login(`${randomUUID()}@example.com`).expect(401);
    const wrong = await login(existing.email).expect(401);
    expect(unknown.body).toEqual(wrong.body);
    for (let i = 0; i < 3; i++) await login(existing.email).expect(401);
    await login(existing.email).expect(429);
  });

  it('returns full API key once, stores only digest, enforces tenant revoke and rejects revoked ingestion', async () => {
    const created = await key();
    expect(created.key).toMatch(/^hr_live_[a-f0-9]{64}$/);
    const stored = await prisma.apiKey.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored.keyHash).toBe(createHash('sha256').update(created.key).digest('hex'));
    expect(stored.keyHash).not.toBe(created.key);
    const list = await get('/api-keys', owner.token).expect(200);
    expect(list.body[0]).toMatchObject({ id: created.id, revokedAt: null });
    expect(JSON.stringify(list.body)).not.toContain(created.key);
    expect(list.body[0].keyHash).toBeUndefined();
    await get('/api-keys', stranger.token).expect(200).expect(({ body }) => expect(body).toEqual([]));
    await remove(`/api-keys/${created.id}`, stranger.token).expect(404);
    await post('/events', created.key).send({ type: 'x', payload: {} }).expect(202);
    await remove(`/api-keys/${created.id}`, owner.token).expect(204);
    await post('/events', created.key).send({ type: 'x', payload: {} }).expect(401);
    await remove(`/api-keys/${created.id}`, owner.token).expect(404);
    await post('/events', owner.token).send({ type: 'x', payload: {} }).expect(401);
    await post('/api-keys', created.key).send({}).expect(401);
    await post('/api-keys', owner.token).send({ userId: stranger.id }).expect(400);
  });

  it('never exceeds 10 active keys under concurrent creation; revocation frees a slot', async () => {
    const results = await Promise.all(Array.from({ length: 15 }, () => post('/api-keys', owner.token).send({})));
    expect(results.filter(({ status }) => status === 201)).toHaveLength(10);
    expect(results.filter(({ status }) => status === 409)).toHaveLength(5);
    expect(await prisma.apiKey.count({ where: { userId: owner.id, revokedAt: null } })).toBe(10);
    await remove(`/api-keys/${results.find(({ status }) => status === 201)!.body.id}`, owner.token).expect(204);
    await key();
  });

  it('isolates endpoint CRUD, masks lists, validates atomic patches and preserves soft-deleted history', async () => {
    const created = await endpoint({ description: 'original' });
    expect(created.signingSecret).toMatch(/^whsec_[a-f0-9]{64}$/);
    await get('/endpoints', owner.token).expect(200).expect(({ body }) => expect(body[0].signingSecret).toBe('********'));
    await get(`/endpoints/${created.id}`, owner.token).expect(200).expect(({ body }) => expect(body.signingSecret).toBe(created.signingSecret));
    await get(`/endpoints/${created.id}`, stranger.token).expect(404);
    await patch(`/endpoints/${created.id}`, stranger.token).send({ description: 'stolen' }).expect(404);
    await remove(`/endpoints/${created.id}`, stranger.token).expect(404);
    await patch(`/endpoints/${created.id}`, owner.token).send({ description: 'changed', url: 'https://127.0.0.1' }).expect(400);
    await get(`/endpoints/${created.id}`, owner.token).expect(200).expect(({ body }) => expect(body.description).toBe('original'));
    await patch(`/endpoints/${created.id}`, owner.token).send({ description: null }).expect(200).expect(({ body }) => {
      expect(body.description).toBeNull(); expect(body.url).toBe(created.url); expect(body.eventTypes).toEqual(['order.paid']);
    });
    for (const invalid of [{ eventTypes: [] }, { eventTypes: null }, { url: null }, { status: null }, { status: 'INVALID' }, { signingSecret: 'client-secret' }]) {
      await patch(`/endpoints/${created.id}`, owner.token).send(invalid).expect(400);
    }
    const duplicate = await endpoint();
    expect(duplicate.signingSecret).not.toBe(created.signingSecret);
    const producer = await key();
    const ingested = await post('/events', producer.key).send({ type: 'order.paid', payload: {} }).expect(202);
    await remove(`/endpoints/${created.id}`, owner.token).expect(204);
    await get(`/endpoints/${created.id}`, owner.token).expect(404);
    await patch(`/endpoints/${created.id}`, owner.token).send({ status: 'ACTIVE' }).expect(404);
    const record = await prisma.endpoint.findUniqueOrThrow({ where: { id: created.id } });
    expect(record.deletedAt).not.toBeNull();
    expect(await prisma.delivery.count({ where: { eventId: ingested.body.eventId, endpointId: created.id } })).toBe(1);
    await get('/endpoints', owner.token).expect(200).expect(({ body }) => expect(body.map((item: { id: string }) => item.id)).toEqual([duplicate.id]));
  });

  it('rejects SSRF through the real API and repeats destination checks', async () => {
    for (const url of ['https://127.0.0.1', 'https://localhost', 'https://10.0.0.1', 'https://169.254.169.254', 'https://[::1]', 'http://8.8.8.8', 'ftp://8.8.8.8', 'https://8.8.8.8:8080']) {
      await post('/endpoints', owner.token).send({ url, eventTypes: ['*'] }).expect(400);
    }
    const urls = app.get(EndpointUrlValidationService);
    const resolve = jest.spyOn(urls, 'resolveAddresses').mockResolvedValue([{ address: '127.0.0.1', family: 4 }]);
    await post('/endpoints', owner.token).send({ url: 'https://internal.example.com', eventTypes: ['*'] }).expect(400);
    resolve.mockRestore();
    app.get(ConfigService).set('ALLOW_INSECURE_HTTP_ENDPOINTS', 'true');
    try { await endpoint({ url: 'http://8.8.8.8' }); } finally { app.get(ConfigService).set('ALLOW_INSECURE_HTTP_ENDPOINTS', 'false'); }
    expect(await prisma.endpoint.count({ where: { userId: owner.id } })).toBe(1);
  });

  it('fans out exactly once to active matching endpoints of the producer tenant', async () => {
    const exact = await endpoint();
    const wildcard = await endpoint({ eventTypes: ['*', 'order.paid'] });
    await endpoint({ eventTypes: ['other'] });
    await endpoint({ status: 'PAUSED' });
    await endpoint({ status: 'DISABLED' });
    const deleted = await endpoint();
    await remove(`/endpoints/${deleted.id}`, owner.token).expect(204);
    await endpoint({}, stranger.token);
    const producer = await key();
    const response = await post('/events', producer.key).send({ type: 'order.paid', payload: { amount: 250000 } }).expect(202);
    const event = await prisma.event.findUniqueOrThrow({ where: { id: response.body.eventId }, include: { deliveries: true } });
    expect(event.userId).toBe(owner.id);
    expect(event.deliveries.map((delivery) => delivery.endpointId).sort()).toEqual([exact.id, wildcard.id].sort());
    expect(event.deliveries.every((delivery) => delivery.status === 'PENDING' && delivery.attemptCount === 0)).toBe(true);
    await post('/events', producer.key).send({ type: 'unmatched', payload: {} }).expect(202);
    await post('/events', producer.key).send({ type: 'x', payload: [] }).expect(400);
    await post('/events', producer.key).send({ type: ' ', payload: {} }).expect(400);
    await post('/events', producer.key).send({ type: 'x', payload: {}, userId: stranger.id }).expect(400);
    await post('/events', producer.key).send({ type: 'x', payload: { large: 'x'.repeat(256 * 1024) } }).expect(413);
  });

  it('returns one event and one fan-out set for 50 concurrent identical idempotency requests', async () => {
    const destination = await endpoint();
    const producer = await key();
    const keyValue = randomUUID();
    const responses = await Promise.all(Array.from({ length: 50 }, () => post('/events', producer.key).set('Idempotency-Key', keyValue).send({ type: 'order.paid', payload: { a: 1, b: { c: 2 } } })));
    expect(responses.map(({ status }) => status)).toEqual(Array(50).fill(202));
    const ids = new Set(responses.map(({ body }) => body.eventId));
    expect(ids.size).toBe(1);
    const eventId = responses[0].body.eventId as string;
    expect(await prisma.event.count({ where: { userId: owner.id, idempotencyKey: keyValue } })).toBe(1);
    expect(await prisma.delivery.count({ where: { eventId, endpointId: destination.id } })).toBe(1);
    await post('/events', producer.key).set('Idempotency-Key', keyValue).send({ payload: { b: { c: 2 }, a: 1 }, type: 'order.paid' }).expect(202).expect(({ body }) => expect(body.eventId).toBe(eventId));
    await post('/events', producer.key).set('Idempotency-Key', keyValue).send({ type: 'order.paid', payload: { a: 2 } }).expect(409);
    const otherKey = await key(stranger.token);
    await post('/events', otherKey.key).set('Idempotency-Key', keyValue).send({ type: 'x', payload: {} }).expect(202).expect(({ body }) => expect(body.eventId).not.toBe(eventId));
    const fresh = await Promise.all([1, 2].map(() => post('/events', producer.key).send({ type: 'x', payload: {} }).expect(202)));
    expect(fresh[0].body.eventId).not.toBe(fresh[1].body.eventId);
    await post('/events', producer.key).set('Idempotency-Key', '').send({ type: 'x', payload: {} }).expect(400);
    await post('/events', producer.key).set('Idempotency-Key', 'a'.repeat(256)).send({ type: 'x', payload: {} }).expect(400);
  });

  it('rolls back the event when PostgreSQL rejects fan-out delivery insertion', async () => {
    await endpoint();
    const producer = await key();
    await prisma.$executeRawUnsafe("CREATE FUNCTION hookrelay_test_fail_delivery() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN IF EXISTS (SELECT 1 FROM events WHERE id = NEW.event_id AND type = 'test.rollback') THEN RAISE EXCEPTION 'injected delivery failure'; END IF; RETURN NEW; END $$");
    try {
      await prisma.$executeRawUnsafe('CREATE TRIGGER hookrelay_test_fail_delivery BEFORE INSERT ON deliveries FOR EACH ROW EXECUTE FUNCTION hookrelay_test_fail_delivery()');
      await post('/events', producer.key).set('Idempotency-Key', 'rollback').send({ type: 'test.rollback', payload: {} }).expect(202);
      // No matching endpoint means no failing INSERT; add the wildcard and retry another key.
      await endpoint({ eventTypes: ['*'] });
      await post('/events', producer.key).set('Idempotency-Key', 'rollback-fail').send({ type: 'test.rollback', payload: {} }).expect(500);
      expect(await prisma.event.count({ where: { userId: owner.id, idempotencyKey: 'rollback-fail' } })).toBe(0);
    } finally {
      await prisma.$executeRawUnsafe('DROP TRIGGER IF EXISTS hookrelay_test_fail_delivery ON deliveries');
      await prisma.$executeRawUnsafe('DROP FUNCTION hookrelay_test_fail_delivery()');
    }
  });

  it('keeps the first payload immutable when different content races on one key', async () => {
    await endpoint();
    const producer = await key();
    const keyValue = randomUUID();
    const responses = await Promise.all(Array.from({ length: 20 }, (_, i) => post('/events', producer.key)
      .set('Idempotency-Key', keyValue).send({ type: 'order.paid', payload: { value: i % 2 } })));
    expect(responses.filter(({ status }) => status === 202)).toHaveLength(10);
    expect(responses.filter(({ status }) => status === 409)).toHaveLength(10);
    expect(await prisma.event.count({ where: { userId: owner.id, idempotencyKey: keyValue } })).toBe(1);
    const winner = await prisma.event.findUniqueOrThrow({ where: { userId_idempotencyKey: { userId: owner.id, idempotencyKey: keyValue } } });
    expect(winner.payload).toEqual({ value: responses[0].status === 202 ? 0 : 1 });
    expect(await prisma.delivery.count({ where: { eventId: winner.id } })).toBe(1);
  });

  it('accepts ingestion against real PostgreSQL when Redis is unavailable', async () => {
    const producer = await key();
    await endpoint();
    const unavailable = new Redis('redis://127.0.0.1:1', { lazyConnect: true, connectTimeout: 200, retryStrategy: () => null });
    unavailable.on('error', () => undefined);
    await expect(unavailable.connect()).rejects.toThrow();
    if (unavailable.status !== 'end') await new Promise<void>((resolve) => unavailable.once('end', resolve));
    const config = app.get(ConfigService);
    const previous = config.get<string>('REDIS_URL');
    config.set('REDIS_URL', 'redis://127.0.0.1:1');
    try {
      const result = await post('/events', producer.key).send({ type: 'order.paid', payload: {} }).expect(202);
      expect(await prisma.delivery.count({ where: { eventId: result.body.eventId } })).toBe(1);
    } finally { config.set('REDIS_URL', previous); }
  });

  it('enforces subscription and attempt constraints in PostgreSQL and exposes API contracts', async () => {
    const destination = await endpoint();
    await expect(prisma.endpoint.update({ where: { id: destination.id }, data: { eventTypes: [] } })).rejects.toThrow();
    await expect(prisma.$executeRaw`UPDATE endpoints SET event_types = NULL WHERE id = ${destination.id}::uuid`).rejects.toThrow();
    const producer = await key();
    const event = await post('/events', producer.key).send({ type: 'order.paid', payload: {} }).expect(202);
    const delivery = await prisma.delivery.findFirstOrThrow({ where: { eventId: event.body.eventId } });
    await expect(prisma.delivery.update({ where: { id: delivery.id }, data: { attemptCount: -1 } })).rejects.toThrow();
    await expect(prisma.deliveryAttempt.create({ data: { deliveryId: delivery.id, attemptNumber: 0 } })).rejects.toThrow();
    await request(app.getHttpServer()).get('/docs-json').expect(200).expect(({ body }) => {
      expect(body.paths['/api/v1/events'].post.security).toEqual([{ producer: [] }]);
      expect(body.paths['/api/v1/endpoints/{id}'].patch).toBeDefined();
      expect(body.components.schemas.CreateEventDto.properties.payload.type).toBe('object');
    });
  });
});
