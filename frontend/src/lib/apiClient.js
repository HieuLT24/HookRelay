import { API_URL } from '../config/env.js';

export async function apiRequest(path, options = {}) {
  const { token, body, headers, onUnauthorized, ...requestOptions } = options;
  let response;
  try {
    response = await fetch(`${API_URL}${path}`, {
      ...requestOptions,
      headers: {
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
  } catch (error) {
    if (error.name === 'AbortError') throw error;
    throw new Error('Cannot connect to HookRelay. Check that the API is running and try again.');
  }

  if (response.status === 204) return null;
  const payload = await response.json().catch(() => null);
  if (!response.ok) {
    const message = Array.isArray(payload?.message) ? payload.message.join(', ') : payload?.message ?? 'Something went wrong. Please try again.';
    const error = new Error(message);
    error.status = response.status;
    if (response.status === 401) onUnauthorized?.();
    throw error;
  }

  return payload;
}
