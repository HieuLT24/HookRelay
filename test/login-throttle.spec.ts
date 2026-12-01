import { LoginThrottleService } from '../src/modules/auth/login-throttle.service';

describe('login throttling', () => {
  afterEach(() => jest.restoreAllMocks());

  it('keeps IP and email failure budgets independent across successful logins', () => {
    const throttle = new LoginThrottleService();
    for (let i = 0; i < 4; i++) throttle.recordFailure('ip-one', 'victim@example.com');
    throttle.clear('ip-one', 'legitimate@example.com');
    throttle.recordFailure('ip-one', 'other@example.com');
    expect(() => throttle.assertAllowed('ip-one', 'new@example.com')).toThrow();
    throttle.recordFailure('ip-two', 'victim@example.com');
    expect(() => throttle.assertAllowed('ip-three', 'victim@example.com')).toThrow();
  });

  it('expires the failure window and block', () => {
    const now = jest.spyOn(Date, 'now').mockReturnValue(1000);
    const throttle = new LoginThrottleService();
    for (let i = 0; i < 5; i++) throttle.recordFailure('ip', 'email');
    now.mockReturnValue(61001);
    expect(() => throttle.assertAllowed('ip', 'email')).not.toThrow();
  });
});
