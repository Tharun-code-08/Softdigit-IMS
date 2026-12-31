import { isPhoneAppSignIn } from './phone-app-sign-in';

describe('whether a sign-in is the phone app’s', () => {
  const prisma = (client: string | null) => {
    const findUnique = jest.fn().mockResolvedValue({ client });
    return { db: { session: { findUnique } } as never, findUnique };
  };

  it('is not, without a device', async () => {
    const { db, findUnique } = prisma('mobile-app');
    await expect(isPhoneAppSignIn(db, { sessionId: 's' })).resolves.toBe(false);
    expect(findUnique).not.toHaveBeenCalled();
  });

  it('reads it from the sign-in, so the HR app keeps its own rules', async () => {
    await expect(isPhoneAppSignIn(prisma('mobile-app').db, { appDeviceId: 'd', sessionId: 's' })).resolves.toBe(true);
    await expect(isPhoneAppSignIn(prisma('hr-app').db, { appDeviceId: 'd', sessionId: 's' })).resolves.toBe(false);
    // A token that names no sign-in is held to the stricter rule.
    await expect(isPhoneAppSignIn(prisma('hr-app').db, { appDeviceId: 'd' })).resolves.toBe(true);
  });
});
