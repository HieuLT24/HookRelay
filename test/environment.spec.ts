import { validateEnvironment } from '../src/config/environment';

const valid = { DATABASE_URL: 'postgresql://localhost/hookrelay_test', REDIS_URL: 'redis://localhost:6379', JWT_SECRET: 'a'.repeat(32) };

describe('environment validation', () => {
  it('sets bounded defaults and rejects missing or invalid values', () => {
    expect(validateEnvironment(valid)).toMatchObject({ PORT: 3000, ALLOW_INSECURE_HTTP_ENDPOINTS: 'false' });
    for (const patch of [{ DATABASE_URL: '' }, { REDIS_URL: 'https://localhost' }, { JWT_SECRET: 'short' }, { PORT: '0' }, { WEBHOOK_TIMEOUT_MS: 'abc' }, { ALLOW_INSECURE_HTTP_ENDPOINTS: 'yes' }]) {
      expect(() => validateEnvironment({ ...valid, ...patch })).toThrow();
    }
  });

  it('permits HTTP only explicitly in development/test', () => {
    expect(() => validateEnvironment({ ...valid, ALLOW_INSECURE_HTTP_ENDPOINTS: 'true', NODE_ENV: 'production' })).toThrow();
    expect(validateEnvironment({ ...valid, ALLOW_INSECURE_HTTP_ENDPOINTS: 'true', NODE_ENV: 'test' })).toBeDefined();
  });
});
