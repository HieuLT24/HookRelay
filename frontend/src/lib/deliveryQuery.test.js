import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deliveryListPath } from '../features/delivery/deliveryQuery.js';

test('delivery queries omit empty filters and send a 1-based page', () => {
  assert.equal(deliveryListPath({ endpointId: ' ', status: '', from: '', to: '' }, 2), '/deliveries?page=2&limit=20');
});

test('delivery filters preserve IDs and cover both ends of the selected local minutes', () => {
  const path = deliveryListPath({
    endpointId: ' endpoint-id ', status: 'SUCCEEDED', from: '2026-01-15T08:30', to: '2026-01-15T09:45',
  }, 1);
  const query = new URL(path, 'http://example.test').searchParams;
  assert.equal(query.get('endpointId'), 'endpoint-id');
  assert.equal(query.get('status'), 'SUCCEEDED');
  assert.equal(query.get('from'), new Date(2026, 0, 15, 8, 30).toISOString());
  assert.equal(query.get('to'), new Date(2026, 0, 15, 9, 45, 59, 999).toISOString());
});
