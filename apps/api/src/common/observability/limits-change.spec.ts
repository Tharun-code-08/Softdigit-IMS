import { BadRequestException, ConflictException } from '@nestjs/common';
import { assertLimitUnchanged, parseLimitsChange } from './limits-change';
import { ratePolicySchema } from './usage-policy';

const requestId = '6f1c1d4e-1a2b-4c3d-8e9f-0a1b2c3d4e5f';

describe('limits changes', () => {
  it('needs a reason, a request id and the version that was read', () => {
    expect(() => parseLimitsChange({ limit: 5, windowSeconds: 60 }, ratePolicySchema, 'bad')).toThrow(BadRequestException);
    expect(() => parseLimitsChange({ value: { limit: 5, windowSeconds: 60 }, reason: 'x', requestId, expectedVersion: null }, ratePolicySchema, 'bad')).toThrow(BadRequestException);
    expect(() => parseLimitsChange({ value: { limit: 5, windowSeconds: 60 }, reason: 'Importing stock', requestId }, ratePolicySchema, 'bad')).toThrow(BadRequestException);
    expect(parseLimitsChange({ value: { limit: 5, windowSeconds: 60 }, reason: '  Importing stock ', requestId, expectedVersion: null }, ratePolicySchema, 'bad')).toEqual({ value: { limit: 5, windowSeconds: 60 }, reason: 'Importing stock', requestId, expectedVersion: null });
  });

  it('still validates the limit itself', () => {
    const err = (() => { try { parseLimitsChange({ value: { limit: -1, windowSeconds: 60 }, reason: 'Importing stock', requestId, expectedVersion: null }, ratePolicySchema, 'Invalid rate policy'); } catch (e) { return e as BadRequestException; } })();
    expect(err?.getResponse()).toMatchObject({ code: 'LIMITS_POLICY_INVALID', message: 'Invalid rate policy' });
  });

  it('refuses a save over a change made after the read', async () => {
    const at = new Date('2027-06-21T10:00:00.000Z');
    const tx = { $executeRaw: jest.fn().mockResolvedValue(1), companySetting: { findUnique: jest.fn().mockResolvedValue({ updatedAt: at }) } };
    await expect(assertLimitUnchanged(tx as never, 'c1', 'rate', at.toISOString())).resolves.toBeUndefined();
    await expect(assertLimitUnchanged(tx as never, 'c1', 'rate', null)).rejects.toBeInstanceOf(ConflictException);
    await expect(assertLimitUnchanged(tx as never, 'c1', 'rate', '2027-06-21T09:00:00.000Z')).rejects.toBeInstanceOf(ConflictException);
    tx.companySetting.findUnique.mockResolvedValue(null);
    await expect(assertLimitUnchanged(tx as never, 'c1', 'rate', null)).resolves.toBeUndefined();
    expect(tx.$executeRaw).toHaveBeenCalled();
  });
});
