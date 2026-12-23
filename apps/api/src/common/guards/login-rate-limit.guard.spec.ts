import { LoginLockoutService } from './login-rate-limit.guard';

describe('LoginLockoutService', () => {
  const lockedFor = (seconds: number) => new LoginLockoutService({ get: async () => '1', ttl: async () => seconds } as never);

  it('says that the login is locked, and for how long', async () => {
    await expect(lockedFor(601).assertNotLocked('a@example.com')).rejects.toMatchObject({
      message: 'Too many failed login attempts. Try again in 11 minutes.',
      response: { statusCode: 400, code: 'LOGIN_LOCKED', details: { retryAfterSeconds: 601 } },
    });
  });

  it('lets everybody else through, also without Redis', async () => {
    await expect(new LoginLockoutService({ get: async () => null } as never).assertNotLocked('a@example.com')).resolves.toBeUndefined();
    await expect(new LoginLockoutService(null).assertNotLocked('a@example.com')).resolves.toBeUndefined();
  });
});
