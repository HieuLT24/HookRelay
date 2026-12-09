import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { ConfigService } from '@nestjs/config';
import { ApiKeysService } from '../src/modules/api-keys/api-keys.service';
import { AppModule } from '../src/app.module';
import { setupApi } from '../src/common/setup-api';
import { PrismaService } from '../src/prisma/prisma.service';

describe('Delivery history API', () => {
  const owner = randomUUID();
  const stranger = randomUUID();
  const archivedEndpoint = randomUUID();
  const activeEndpoint = randomUUID();
  const foreignEndpoint = randomUUID();
  const succeeded = randomUUID();
  const retrying = randomUUID();
  const pending = randomUUID();
  const foreignDelivery = randomUUID();
  const eventId = randomUUID();
  const first = '2026-03-01T10:00:00.000Z';
  const second = '2026-03-02T10:00:00.000Z';
  const third = '2026-03-03T10:00:00.000Z';
  const nextRetry = '2026-03-02T10:01:00.000Z';
  const secret = 'history-test-endpoint-secret';
  let app: INestApplication;
  let prisma: PrismaService;
  let token: string;

  const get = (suffix = '') => request(app.getHttpServer()).get('/api/v1/deliveries' + suffix);
  const read = (suffix = '') => get(suffix).set('Authorization', 'Bearer ' + token);

  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    app = module.createNestApplication({ bodyParser: false, logger: false });
    setupApi(app);
    await app.init();
    prisma = app.get(PrismaService);
    token = await app.get(JwtService).signAsync({ sub: owner });
    await prisma.user.createMany({ data: [owner, stranger].map(id => ({
      id, email: id + '@example.com', passwordHash: 'unused',
    })) });
    await prisma.endpoint.createMany({ data: [
      { id: archivedEndpoint, userId: owner, deletedAt: new Date(third) },
      { id: activeEndpoint, userId: owner }, { id: foreignEndpoint, userId: stranger },
    ].map(row => ({ ...row, url: 'https://receiver.invalid/hook', signingSecret: secret, eventTypes: ['*'] })) });

    const retryEvent = randomUUID();
    const foreignEvent = randomUUID();
    await prisma.event.createMany({ data: [
      { id: eventId, userId: owner }, { id: retryEvent, userId: owner }, { id: foreignEvent, userId: stranger },
    ].map(row => ({ ...row, type: 'order.paid', payload: { orderId: 42 }, createdAt: first })) });
    await prisma.delivery.createMany({ data: [
      { id: succeeded, eventId, endpointId: archivedEndpoint, status: 'SUCCEEDED', attemptCount: 2, lastStatusCode: 200, createdAt: first },
      { id: retrying, eventId: retryEvent, endpointId: activeEndpoint, status: 'RETRYING', attemptCount: 1, nextAttemptAt: nextRetry, createdAt: second },
      { id: pending, eventId, endpointId: activeEndpoint, createdAt: third },
      { id: foreignDelivery, eventId: foreignEvent, endpointId: foreignEndpoint, createdAt: third },
    ] });
    // Insert the successful attempt first: the API must order history by attempt number, not insertion.
    await prisma.deliveryAttempt.createMany({ data: [
      { deliveryId: succeeded, attemptNumber: 2, startedAt: second, statusCode: 200, durationMs: 8 },
      { deliveryId: succeeded, attemptNumber: 1, startedAt: first, statusCode: 503, error: 'Receiver returned HTTP 503',
        durationMs: 14, responseSnippet: 'private receiver body' },
      { deliveryId: retrying, attemptNumber: 1, startedAt: second, error: 'Webhook timed out' },
    ] });
  });

  afterAll(async () => {
    try {
      if (prisma) {
        const userId = { in: [owner, stranger] };
        await prisma.delivery.deleteMany({ where: { event: { userId } } });
        await prisma.user.deleteMany({ where: { id: userId } });
      }
    } finally {
      await app?.close();
    }
  });

  it('lists events, returns fan-out, hides foreign events and reports infrastructure health', async () => {
    const history = request(app.getHttpServer());
    await history.get('/api/v1/events').expect(401);
    const list = await history.get('/api/v1/events').query({ type: 'order.paid', limit: 1 })
      .set('Authorization', 'Bearer ' + token).expect(200);
    expect(list.body).toMatchObject({ total: 2, page: 1 });
    const detail = await history.get('/api/v1/events/' + eventId).set('Authorization', 'Bearer ' + token).expect(200);
    expect(detail.body.deliveries).toHaveLength(2);
    const other = await prisma.event.findFirstOrThrow({ where: { userId: stranger } });
    await history.get('/api/v1/events/' + other.id).set('Authorization', 'Bearer ' + token).expect(404);
    await history.get('/api/v1/health').expect(200, { database: true, redis: true });
  });

  it('atomically replays only failed tenant deliveries without deleting attempts', async () => {
    const clone = await prisma.event.create({ data: { userId: owner, type: 'replay.test', payload: {} } });
    const failed = await prisma.delivery.create({ data: { eventId: clone.id, endpointId: activeEndpoint, status: 'FAILED',
      attemptCount: 9, attempts: { create: { attemptNumber: 9, statusCode: 500 } } } });
    const replay = () => request(app.getHttpServer()).post('/api/v1/deliveries/' + failed.id + '/replay');
    try {
      await replay().expect(401);
      await replay().set('Authorization', 'Bearer ' + await app.get(JwtService).signAsync({ sub: stranger })).expect(404);
      const results = await Promise.all([replay(), replay()].map(r => r.set('Authorization', 'Bearer ' + token)));
      expect(results.map(r => r.status).sort()).toEqual([202, 409]);
      const saved = await prisma.delivery.findUniqueOrThrow({ where: { id: failed.id }, include: { attempts: true } });
      expect(saved).toMatchObject({ status: 'PENDING', cycleStart: 9, attemptCount: 9, attempts: [{ statusCode: 500 }] });
    } finally { await prisma.event.delete({ where: { id: clone.id } }); }
  });

  it('limits a producer key independently without depending on Redis', async () => {
    const keys = new ApiKeysService(prisma, new ConfigService({ INGEST_PER_SECOND: 1 }));
    const firstKey = await keys.create(owner, {});
    const secondKey = await keys.create(owner, {});
    // A burst can cross a second boundary, but cannot all be admitted.
    const burst = await Promise.allSettled(Array.from({length: 8}, () => keys.authenticate(firstKey.key)));
    expect(burst.some(r => r.status === 'fulfilled')).toBe(true);
    expect(burst.some(r => r.status === 'rejected' && r.reason.getStatus() === 429)).toBe(true);
    expect((await keys.authenticate(secondKey.key)).id).toBe(owner);
  });

  it('rotates a secret with a grace period and scopes bulk replay to one endpoint', async () => {
    const api = request(app.getHttpServer());
    const endpoint = await prisma.endpoint.create({data: {userId: owner, url: 'https://example.org/hook', eventTypes: ['*'], signingSecret: secret}});
    const rotate = () => api.post('/api/v1/endpoints/' + endpoint.id + '/rotate-secret').set('Authorization', 'Bearer ' + token);
    const rotated = await rotate().expect(200);
    expect(rotated.body.signingSecret).not.toBe(secret);
    const stored = await prisma.endpoint.findUniqueOrThrow({where: {id: endpoint.id}});
    expect(stored.previousSecret).toBe(secret);
    await rotate().expect(409);
    const failed = await prisma.delivery.create({data: {eventId, endpointId: endpoint.id, status: 'FAILED', attemptCount: 1}});
    try {
      const bulk = () => api.post('/api/v1/endpoints/' + endpoint.id + '/replay-failed').set('Authorization', 'Bearer ' + token);
      await bulk().expect(202, {queued: 1});
      await bulk().expect(202, {queued: 0});
    } finally { await prisma.delivery.delete({where: {id: failed.id}}); }
  });

  it('requires a JWT and does not reveal another tenant’s records', async () => {
    await get().expect(401);
    await get('/' + succeeded).expect(401);
    await read('/' + foreignDelivery).expect(404);
    await read('/' + randomUUID()).expect(404);
    const filtered = await read().query({ endpointId: foreignEndpoint }).expect(200);
    expect(filtered.body).toMatchObject({ items: [], total: 0 });
  });

  it('paginates newest first with a tenant-scoped total, including archived endpoints', async () => {
    const firstPage = await read().query({ page: 1, limit: 2 }).expect(200);
    expect(firstPage.body).toMatchObject({ page: 1, limit: 2, total: 3, items: [
      { id: pending, nextAttemptAt: null }, { id: retrying, nextAttemptAt: nextRetry },
    ] });
    const secondPage = await read().query({ page: 2, limit: 2 }).expect(200);
    expect(secondPage.body).toMatchObject({ page: 2, limit: 2, total: 3, items: [
      { id: succeeded, eventType: 'order.paid', endpointId: archivedEndpoint, attemptCount: 2, lastStatusCode: 200 },
    ] });
    expect(secondPage.text).not.toContain(secret);
    expect(secondPage.body.items[0]).not.toHaveProperty('event.payload');
  });

  it('filters by endpoint, status, and inclusive delivery creation time', async () => {
    const endpoint = await read().query({ endpointId: activeEndpoint }).expect(200);
    expect(endpoint.body).toMatchObject({ total: 2, items: [{ id: pending }, { id: retrying }] });
    const status = await read().query({ status: 'SUCCEEDED' }).expect(200);
    expect(status.body).toMatchObject({ total: 1, items: [{ id: succeeded }] });
    const range = await read().query({ from: second, to: second }).expect(200);
    expect(range.body).toMatchObject({ total: 1, items: [{ id: retrying }] });
    const none = await read().query({ endpointId: activeEndpoint, status: 'SUCCEEDED', from: first }).expect(200);
    expect(none.body).toMatchObject({ total: 0, items: [] });
  });

  it('rejects invalid filters, pagination, and reversed ranges', async () => {
    for (const query of [{ endpointId: 'invalid' }, { status: 'unknown' }, { from: 'noon' },
      { page: 0 }, { limit: 101 }, { from: third, to: first }]) {
      await read().query(query).expect(400);
    }
  });

  it('returns the event and both attempts for a success, without exposing secrets or receiver bodies', async () => {
    const detail = await read('/' + succeeded).expect(200);
    expect(detail.body).toMatchObject({
      id: succeeded, status: 'SUCCEEDED', nextAttemptAt: null,
      event: { id: eventId, type: 'order.paid', payload: { orderId: 42 }, createdAt: first },
      attempts: [
        { attemptNumber: 1, startedAt: first, statusCode: 503, durationMs: 14, error: 'Receiver returned HTTP 503' },
        { attemptNumber: 2, startedAt: second, statusCode: 200, durationMs: 8, error: null },
      ],
    });
    expect(detail.text).not.toContain(secret);
    expect(detail.text).not.toContain('private receiver body');
  });

  it('distinguishes a transport error with a scheduled retry from a delivery not yet attempted', async () => {
    const retry = await read('/' + retrying).expect(200);
    expect(retry.body).toMatchObject({
      status: 'RETRYING', nextAttemptAt: nextRetry,
      attempts: [{ attemptNumber: 1, startedAt: second, statusCode: null, error: 'Webhook timed out' }],
    });
    const waiting = await read('/' + pending).expect(200);
    expect(waiting.body).toMatchObject({ status: 'PENDING', attempts: [], nextAttemptAt: null });
  });
});
