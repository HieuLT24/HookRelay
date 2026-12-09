export function validateEnvironment(env: Record<string, unknown>): Record<string, unknown> {
  const result = { ...env };
  for (const [name, protocols] of [
    ['DATABASE_URL', ['postgres:', 'postgresql:']],
    ['REDIS_URL', ['redis:', 'rediss:']],
  ] as const) {
    try {
      const url = new URL(String(env[name] ?? ''));
      if (!protocols.some((protocol) => protocol === url.protocol) || !url.hostname) throw new Error();
    } catch {
      throw new Error(`${name} must be a valid connection URL`);
    }
  }
  if (typeof env.JWT_SECRET !== 'string' || env.JWT_SECRET.length < 32) {
    throw new Error('JWT_SECRET must contain at least 32 characters');
  }
  for (const [name, fallback, maximum] of [
    ['PORT', 3000, 65535], ['WEBHOOK_TIMEOUT_MS', 10000, 120000], ['WEBHOOK_MAX_RETRIES', 8, 100],
  ] as const) {
    const value = Number(env[name] ?? fallback);
    if (!Number.isInteger(value) || value < 1 || value > maximum) throw new Error(`${name} is invalid`);
    result[name] = value;
  }
  for (const name of ['INGEST_PER_SECOND', 'ENDPOINT_PER_SECOND', 'ENDPOINT_CONCURRENCY', 'BREAKER_FAILURES']) {
    const value = Number(env[name] ?? 0);
    if (!Number.isInteger(value) || value < 0 || value > 100000) throw new Error(`${name} is invalid`);
    result[name] = value;
  }
  const allowHttp = env.ALLOW_INSECURE_HTTP_ENDPOINTS ?? 'false';
  if (allowHttp !== 'true' && allowHttp !== 'false') throw new Error('ALLOW_INSECURE_HTTP_ENDPOINTS must be true or false');
  if (allowHttp === 'true' && env.NODE_ENV !== 'development' && env.NODE_ENV !== 'test') {
    throw new Error('HTTP endpoints are allowed only in development or test');
  }
  result.ALLOW_INSECURE_HTTP_ENDPOINTS = allowHttp;
  return result;
}
