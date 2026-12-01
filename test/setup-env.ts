const databaseUrl = process.env.TEST_DATABASE_URL ?? 'postgresql://hookrelay:hookrelay@127.0.0.1:55432/hookrelay_test?schema=public';
const database = new URL(databaseUrl);
if (!['127.0.0.1', 'localhost'].includes(database.hostname) || database.pathname !== '/hookrelay_test') {
  throw new Error('Integration tests require a local hookrelay_test database');
}
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = databaseUrl;
process.env.REDIS_URL = process.env.TEST_REDIS_URL ?? 'redis://127.0.0.1:56379';
process.env.JWT_SECRET = 'hookrelay-integration-only-secret-32-characters';
process.env.ALLOW_INSECURE_HTTP_ENDPOINTS = 'false';
