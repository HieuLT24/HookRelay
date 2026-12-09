import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { apiRequest } from './apiClient.js';

const originalFetch = globalThis.fetch;
afterEach(() => { globalThis.fetch = originalFetch; });

test('sends JSON and bearer authentication without leaking client-only options', async () => {
  globalThis.fetch = async (url, options) => {
    assert.ok(url.endsWith('/endpoints'));
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer dashboard-token');
    assert.equal(options.headers['Content-Type'], 'application/json');
    assert.equal(options.body, JSON.stringify({ eventTypes: ['*'] }));
    assert.equal('token' in options, false);
    assert.equal('onUnauthorized' in options, false);
    return Response.json({ id: 'endpoint-id' }, { status: 201 });
  };
  assert.deepEqual(await apiRequest('/endpoints', {
    method: 'POST', token: 'dashboard-token', body: { eventTypes: ['*'] }, onUnauthorized() {},
  }), { id: 'endpoint-id' });
});

test('successful delete needs no JSON response', async () => {
  globalThis.fetch = async () => new Response(null, { status: 204 });
  assert.equal(await apiRequest('/api-keys/key-id', { method: 'DELETE' }), null);
});

test('retains validation and idempotency conflict details', async () => {
  globalThis.fetch = async () => Response.json({ message: ['eventTypes should not be empty', 'url is invalid'] }, { status: 400 });
  await assert.rejects(apiRequest('/endpoints'), {
    status: 400, message: 'eventTypes should not be empty, url is invalid',
  });
  globalThis.fetch = async () => Response.json({ message: 'Idempotency-Key already used with different content' }, { status: 409 });
  await assert.rejects(apiRequest('/events'), {
    status: 409, message: 'Idempotency-Key already used with different content',
  });
});

test('JWT 401 expires the session but other errors do not', async () => {
  let expired = 0;
  const options = { token: 'dashboard-token', onUnauthorized() { expired += 1; } };
  globalThis.fetch = async () => Response.json({ message: 'Unauthorized' }, { status: 401 });
  await assert.rejects(apiRequest('/endpoints', options), { status: 401 });
  assert.equal(expired, 1);
  globalThis.fetch = async () => Response.json({ message: 'Unavailable' }, { status: 503 });
  await assert.rejects(apiRequest('/endpoints', options), { status: 503 });
  assert.equal(expired, 1);
});

test('producer API-key failures do not expire the dashboard session', async () => {
  globalThis.fetch = async (_url, options) => {
    assert.equal(options.headers.Authorization, 'Bearer producer-key');
    assert.equal(options.headers['Idempotency-Key'], 'order-1042');
    return Response.json({ message: 'Invalid API key' }, { status: 401 });
  };
  await assert.rejects(apiRequest('/events', {
    method: 'POST', token: 'producer-key', headers: { 'Idempotency-Key': 'order-1042' },
    body: { type: 'order.paid', payload: {} },
  }), { status: 401, message: 'Invalid API key' });
});

test('reports a connection failure and preserves request cancellation', async () => {
  globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
  await assert.rejects(apiRequest('/auth/me'), /Cannot connect to HookRelay/);
  const aborted = new DOMException('Cancelled', 'AbortError');
  globalThis.fetch = async () => { throw aborted; };
  await assert.rejects(apiRequest('/endpoints'), (error) => error === aborted);
});
