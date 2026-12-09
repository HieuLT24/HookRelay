import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildEndpointBody } from '../features/endpoints/endpointForm.js';

const original = {
  url: 'https://receiver.example.com/webhooks', description: null,
  status: 'ACTIVE', eventTypes: ['order,paid', ' literal.event '],
};
const editor = { ...original, original, description: '', eventTypes: JSON.stringify(original.eventTypes) };

test('status-only patches do not resend an unchanged URL or literal event names', () => {
  assert.deepEqual(buildEndpointBody({ ...editor, status: 'PAUSED' }), { status: 'PAUSED' });
  assert.deepEqual(buildEndpointBody(editor), {});
});

test('event names containing commas or surrounding spaces survive editing unchanged', () => {
  const body = buildEndpointBody({ ...editor, original: undefined });
  assert.deepEqual(body.eventTypes, ['order,paid', ' literal.event ']);
  assert.deepEqual(buildEndpointBody({ ...editor, eventTypes: '["another,event", "*"]' }), {
    eventTypes: ['another,event', '*'],
  });
});

test('rejects invalid subscriptions instead of sending a destructive patch', () => {
  for (const eventTypes of ['not json', 'null', '{}', '[]', '["x", "x"]', '[42]', '["   "]', JSON.stringify(['x'.repeat(256)])]) {
    assert.throws(() => buildEndpointBody({ ...editor, eventTypes }));
  }
});
