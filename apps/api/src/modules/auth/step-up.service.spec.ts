import { BadRequestException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { signStepUpPass, stepUpPassValid } from '../../common/auth/step-up';
import { FRESH_SIGN_IN_MS, MAX_WRONG_CODES, StepUpService, WRONG_CODES_MS } from './step-up.service';

type Row = { id: string; userId: string; purpose: string; tokenHash: string; attemptCount: number; expiresAt: Date; consumedAt: Date | null };
type Where = Partial<Omit<Row, 'expiresAt' | 'attemptCount'>> & { expiresAt?: { gt: Date }; attemptCount?: { gt?: number; lt?: number } };
type Data = { consumedAt?: Date; attemptCount?: { increment?: number; decrement?: number } };

const PHONE = { id: 'asha', appDeviceId: 'phone-1' };
const OTHER_PHONE = { id: 'asha', appDeviceId: 'phone-2' };
const RIGHT = '111111';

/** One person with an authenticator; phone-1 has a key for the fingerprint. */
function setup() {
  const rows: Row[] = [];
  const matches = (row: Row, { expiresAt, attemptCount, ...same }: Where) =>
    Object.entries(same).every(([key, value]) => row[key as keyof Row] === value) &&
    (!expiresAt || row.expiresAt > expiresAt.gt) &&
    (attemptCount?.gt === undefined || row.attemptCount > attemptCount.gt) &&
    (attemptCount?.lt === undefined || row.attemptCount < attemptCount.lt);
  const write = (row: Row, { consumedAt, attemptCount }: Data) => {
    if (consumedAt) row.consumedAt = consumedAt;
    row.attemptCount += (attemptCount?.increment ?? 0) - (attemptCount?.decrement ?? 0);
  };
  const authChallenge = {
    // A copy, as the database gives one: what is written later is not in it.
    findFirst: jest.fn(async ({ where }: { where: Where }) => {
      const found = rows.find((row) => matches(row, where));
      return found ? { ...found } : null;
    }),
    create: jest.fn(async ({ data }: { data: Partial<Row> }) => {
      const row = { id: `row-${rows.length + 1}`, attemptCount: 0, consumedAt: null, ...data } as Row;
      rows.push(row);
      return row;
    }),
    update: jest.fn(async ({ where, data }: { where: Where; data: Data }) => write(rows.find((row) => matches(row, where))!, data)),
    updateMany: jest.fn(async ({ where, data }: { where: Where; data: Data }) => {
      const found = rows.filter((row) => matches(row, where));
      found.forEach((row) => write(row, data));
      return { count: found.length };
    }),
  };
  const tx = { $executeRaw: jest.fn(), authChallenge };
  const prisma = {
    user: { findUniqueOrThrow: jest.fn(async () => ({ id: 'asha', name: 'Asha', email: 'asha@example.com', mfaEnabled: true, mfaSecretEncrypted: 'secret' })) },
    stepUpDevice: { findUnique: jest.fn(async ({ where }: { where: { userId_deviceId: { deviceId: string } } }) => (where.userId_deviceId.deviceId === 'phone-1' ? { id: 'key-1' } : null)) },
    authChallenge,
    $transaction: jest.fn(async (work: (client: typeof tx) => unknown) => work(tx)),
  };
  const mfa = { verifyAuthenticatorCode: jest.fn(async (_userId: string, code: string) => code === RIGHT) };
  const config = new ConfigService({ JWT_SECRET: 'unit-test-secret-of-32-characters!' });
  const service = new StepUpService(prisma as never, config, mfa as never, {} as never, {} as never);
  const answer = (user: typeof PHONE, code: string) =>
    service.verifyCode(user, code).then(
      ({ token }) => (stepUpPassValid(config, token, user.id, user.appDeviceId) ? 'passed' : 'no pass'),
      (error: BadRequestException) => error.getResponse() as { code?: string; message: string; details?: { retryAfterSeconds: number } },
    );
  return { answer, mfa, rows };
}

describe('wrong codes at "Confirm it is you"', () => {
  it('after the last one no code is taken for a while, not even the right one, on any phone of the person', async () => {
    const { answer, mfa } = setup();
    for (let i = 1; i < MAX_WRONG_CODES; i += 1) expect(await answer(PHONE, '000000')).toMatchObject({ message: 'That code is not correct.' });
    expect(await answer(PHONE, '000000')).toMatchObject({ code: 'TOO_MANY_CODES', message: 'Too many wrong codes. Try again in 30 minutes, or use your fingerprint.' });
    expect(await answer(PHONE, RIGHT)).toMatchObject({ code: 'TOO_MANY_CODES', details: { retryAfterSeconds: expect.any(Number) } });
    // This phone has no fingerprint to offer.
    expect(await answer(OTHER_PHONE, RIGHT)).toMatchObject({ code: 'TOO_MANY_CODES', message: 'Too many wrong codes. Try again in 30 minutes.' });
    // The codes after the last try were not looked at.
    expect(mfa.verifyAuthenticatorCode).toHaveBeenCalledTimes(MAX_WRONG_CODES);
  });

  it('a right one clears them, and so does the time', async () => {
    const { answer, rows } = setup();
    for (let round = 0; round < 3; round += 1) {
      for (let i = 1; i < MAX_WRONG_CODES; i += 1) await answer(PHONE, '000000');
      expect(await answer(PHONE, RIGHT)).toBe('passed');
    }
    for (let i = 0; i < MAX_WRONG_CODES; i += 1) await answer(PHONE, '000000');
    const row = rows.find((one) => one.consumedAt === null)!;
    expect(row.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(WRONG_CODES_MS);
    row.expiresAt = new Date(Date.now() - 1);
    expect(await answer(PHONE, RIGHT)).toBe('passed');
  });

  it('a fault of the server is no try', async () => {
    const { answer, mfa, rows } = setup();
    mfa.verifyAuthenticatorCode.mockRejectedValueOnce(new BadRequestException('Something else'));
    expect(await answer(PHONE, RIGHT)).toMatchObject({ message: 'Something else' });
    expect(rows.map((row) => row.attemptCount)).toEqual([0]);
  });
});

describe('a phone’s fingerprint key', () => {
  const config = new ConfigService({ JWT_SECRET: 'unit-test-secret-of-32-characters!' });
  const phone = { id: 'asha', appDeviceId: 'phone-1', sessionId: 's1' };
  const publicKey = Buffer.alloc(32, 7).toString('base64url');

  function register(session: { createdAt: Date; restoredFromId: string | null } | null, headers: Record<string, unknown> = {}) {
    const upsert = jest.fn();
    const findFirst = jest.fn().mockResolvedValue(session);
    const service = new StepUpService({ session: { findFirst }, stepUpDevice: { upsert } } as never, config, {} as never, {} as never, {} as never);
    return { upsert, findFirst, answer: service.registerKey(phone, publicKey, { headers }) };
  }

  it('is taken right after a sign-in on it, judged by the sign-in of the request', async () => {
    const { answer, upsert, findFirst } = register({ createdAt: new Date(), restoredFromId: null });
    await expect(answer).resolves.toEqual({ registered: true });
    expect(upsert).toHaveBeenCalledTimes(1);
    expect(findFirst.mock.calls[0][0].where).toMatchObject({ id: 's1', userId: 'asha', deviceId: 'phone-1', revokedAt: null });
  });

  it('needs a code later, and always when the sign-in came back by itself on a new phone', async () => {
    const pass = { 'x-step-up': signStepUpPass(config, 'asha', 'phone-1').token };
    for (const session of [null, { createdAt: new Date(Date.now() - FRESH_SIGN_IN_MS - 1000), restoredFromId: null }, { createdAt: new Date(), restoredFromId: 's0' }]) {
      const refused = register(session);
      await expect(refused.answer).rejects.toMatchObject({ status: 403, response: { code: 'STEP_UP_KEY_NEEDS_CODE' } });
      expect(refused.upsert).not.toHaveBeenCalled();
      await expect(register(session, pass).answer).resolves.toEqual({ registered: true });
    }
  });
});
