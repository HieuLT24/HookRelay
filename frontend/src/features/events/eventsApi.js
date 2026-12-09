import { apiRequest } from '../../lib/apiClient.js';

export function ingestEvent({ type, payload }, apiKey, idempotencyKey = '', signal) {
  if (!/^hr_live_[a-f0-9]{64}$/.test(apiKey)) {
    throw new Error('Enter a producer API key in the hr_live_ format.');
  }
  if (typeof type !== 'string' || !/\S/.test(type) || [...type].length > 255) {
    throw new Error('Event type must contain 1–255 characters and cannot be only whitespace.');
  }
  if (payload === null || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new Error('Payload must be a JSON object, not null, an array, or a primitive.');
  }
  if (typeof idempotencyKey !== 'string' || (idempotencyKey !== '' && !/^[\x21-\x7e]{1,255}$/.test(idempotencyKey))) {
    throw new Error('Idempotency-Key must contain 1–255 visible ASCII characters without spaces.');
  }

  return apiRequest('/events', {
    method: 'POST',
    token: apiKey,
    body: { type, payload },
    headers: idempotencyKey === '' ? {} : { 'Idempotency-Key': idempotencyKey },
    signal,
  });
}
