import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { ingestEvent } from '../features/events/eventsApi.js';

const originalFetch = globalThis.fetch;
const producerKey = `hr_live_${'a'.repeat(64)}`;
afterEach(() => { globalThis.fetch = originalFetch; });

test('ingestion uses producer authentication and preserves the idempotency header', async () => {
  globalThis.fetch = async (url, options) => {
    assert.ok(url.endsWith('/events'));
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, `Bearer ${producerKey}`);
    assert.equal(options.headers['Idempotency-Key'], 'order-1042-paid');
    assert.deepEqual(JSON.parse(options.body), { type: 'order.paid', payload: { orderId: 1042 } });
    assert.equal('onUnauthorized' in options, false);
    return Response.json({ eventId: 'accepted-event-id' }, { status: 202 });
  };
  assert.deepEqual(await ingestEvent({ type: 'order.paid', payload: { orderId: 1042 } }, producerKey, 'order-1042-paid'), {
    eventId: 'accepted-event-id',
  });
});

test('invalid credentials, payloads and idempotency keys never reach the server', () => {
  globalThis.fetch = async () => { assert.fail('Invalid input must not be submitted'); };
  const event = { type: 'order.paid', payload: {} };
  assert.throws(() => ingestEvent(event, 'dashboard-jwt'), /producer API key/);
  for (const payload of [null, [], 42, 'invalid']) {
    assert.throws(() => ingestEvent({ ...event, payload }, producerKey), /JSON object/);
  }
  for (const idempotencyKey of ['has spaces', 'line\nbreak', 'a'.repeat(256), 'é']) {
    assert.throws(() => ingestEvent(event, producerKey, idempotencyKey), /Idempotency-Key/);
  }
  assert.throws(() => ingestEvent({ ...event, type: '   ' }, producerKey), /Event type/);
});

test('omits the idempotency header when submitting an independent event', async () => {
  globalThis.fetch = async (_url, options) => {
    assert.equal('Idempotency-Key' in options.headers, false);
    return Response.json({ eventId: 'independent-event' }, { status: 202 });
  };
  await ingestEvent({ type: 'order.paid', payload: {} }, producerKey);
});
