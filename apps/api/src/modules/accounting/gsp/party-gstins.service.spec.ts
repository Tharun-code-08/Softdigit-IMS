import { BadGatewayException, BadRequestException, ConflictException } from '@nestjs/common';
import { gstinCheckChar } from '../../../common/utils/gstin';
import { GspError } from './gst-portal.provider';
import { gstinState, normaliseGstin, PartyGstinsService } from './party-gstins.service';

const gstin = (stateAndPan: string) => `${stateAndPan}${gstinCheckChar(stateAndPan)}`;
const A = gstin('27AAPFU0939F1Z');
const B = gstin('27AAPFU0939F2Z');
const C = gstin('27AAPFU0939F3Z');
const NOW = new Date('2026-11-25T10:00:00Z');
const daysAgo = (d: number) => new Date(NOW.getTime() - d * 24 * 60 * 60 * 1000);
/** What GstPortalService.refused makes of a portal refusal. */
const refusal = (code: string, message = 'refused', retryable = false) => new BadRequestException(`The GST portal did not return it: ${message} (${code})`, { cause: new GspError(code, message, retryable) });

type Setup = {
  customers?: { taxId: string | null }[];
  suppliers?: { taxId: string | null }[];
  lookups?: { gstin: string; status: string; checkedAt: Date }[];
  failures?: { gstin: string; failedAt: Date; errorMessage?: string }[];
  canCheck?: boolean;
  locked?: boolean;
};

function setup(opts: Setup = {}) {
  const prisma = {
    customer: { findMany: jest.fn().mockResolvedValue((opts.customers ?? []).map((c, i) => ({ id: `c${i}`, customerName: `Customer ${i}`, customerCode: `C${i}`, taxId: c.taxId }))) },
    supplier: { findMany: jest.fn().mockResolvedValue((opts.suppliers ?? []).map((s, i) => ({ id: `s${i}`, supplierName: `Supplier ${i}`, supplierCode: `S${i}`, taxId: s.taxId }))) },
    gstinLookup: { findMany: jest.fn().mockResolvedValue((opts.lookups ?? []).map((l) => ({ legalName: 'Name', tradeName: null, cancelledOn: null, ...l }))) },
    gstinCheckFailure: {
      findMany: jest.fn().mockResolvedValue((opts.failures ?? []).map((f) => ({ errorMessage: 'not found', ...f }))),
      upsert: jest.fn().mockResolvedValue({}),
      deleteMany: jest.fn().mockResolvedValue({ count: 0 }),
    },
    gstRegistration: { findFirst: jest.fn().mockResolvedValue(opts.canCheck === false ? null : { id: 'r1' }) },
  };
  const portal = { lookupGstin: jest.fn().mockResolvedValue({}) };
  const redis = { set: jest.fn().mockResolvedValue(opts.locked ? null : 'OK'), eval: jest.fn().mockResolvedValue(1) };
  const service = new PartyGstinsService(prisma as never, portal as never, redis as never);
  return { prisma, portal, redis, service };
}

describe('party GSTIN helpers', () => {
  it('normalises a GSTIN-shaped tax id and leaves out blanks and foreign tax ids', () => {
    expect(normaliseGstin(` ${A.toLowerCase()} `)).toBe(A);
    expect(normaliseGstin(`${A.slice(0, 5)} ${A.slice(5)}`)).toBe(A);
    expect(normaliseGstin('   ')).toBeNull();
    expect(normaliseGstin(null)).toBeNull();
    expect(normaliseGstin('DE123456789')).toBeNull();
    expect(normaliseGstin('12-3456789')).toBeNull();
  });

  it('gives the state from the newer of the last lookup and the last refusal', () => {
    const at = daysAgo(1);
    expect(gstinState(`${A.slice(0, 14)}X`, null)).toBe('INVALID');
    expect(gstinState(A, null)).toBe('UNCHECKED');
    expect(gstinState(A, { status: 'active', checkedAt: at })).toBe('ACTIVE');
    expect(gstinState(A, { status: 'CANCELLED', checkedAt: at })).toBe('CANCELLED');
    expect(gstinState(A, { status: 'SUSPENDED', checkedAt: at })).toBe('SUSPENDED');
    expect(gstinState(A, { status: 'PROVISIONAL', checkedAt: at })).toBe('INACTIVE');
    expect(gstinState(A, null, { failedAt: at })).toBe('REFUSED');
    expect(gstinState(A, { status: 'ACTIVE', checkedAt: daysAgo(2) }, { failedAt: at })).toBe('REFUSED');
    expect(gstinState(A, { status: 'ACTIVE', checkedAt: at }, { failedAt: daysAgo(2) })).toBe('ACTIVE');
  });
});

describe('PartyGstinsService.report', () => {
  it('counts parties by state, distinct GSTINs and those due, and filters', async () => {
    const { service } = setup({
      customers: [{ taxId: A }, { taxId: B }, { taxId: `${C.slice(0, 14)}X` }, { taxId: ' ' }, { taxId: 'DE123456789' }],
      suppliers: [{ taxId: A.toLowerCase() }, { taxId: C }],
      lookups: [
        { gstin: A, status: 'ACTIVE', checkedAt: daysAgo(1) },
        { gstin: B, status: 'CANCELLED', checkedAt: daysAgo(8) },
      ],
      failures: [{ gstin: C, failedAt: daysAgo(2), errorMessage: 'No such GSTIN' }],
    });
    const all = await service.report('co', 'all', NOW);
    expect(all.summary).toMatchObject({ parties: 5, gstins: 3, due: 1, stale: 1, ACTIVE: 2, CANCELLED: 1, REFUSED: 1, UNCHECKED: 0, INVALID: 1 });
    expect(all.canCheck).toBe(true);
    expect(all.rows.find((r) => r.gstin === B)).toMatchObject({ state: 'CANCELLED', stale: true });
    expect(all.rows.find((r) => r.gstin === C)).toMatchObject({ state: 'REFUSED', stale: false, error: 'No such GSTIN' });
    expect((await service.report('co', 'problems', NOW)).rows.map((r) => r.state).sort()).toEqual(['CANCELLED', 'INVALID', 'REFUSED']);
    expect((await service.report('co', 'unchecked', NOW)).rows.map((r) => r.gstin)).toEqual([B]);
  });

  it('asks for no lookups when no party has a valid GSTIN', async () => {
    const { service, prisma } = setup({ customers: [{ taxId: 'bad' }] });
    await service.report('co', 'all', NOW);
    expect(prisma.gstinLookup.findMany).not.toHaveBeenCalled();
  });
});

describe('PartyGstinsService.checkDue', () => {
  it('checks each due GSTIN once, never checked first and then the oldest, up to the limit', async () => {
    const { service, portal, prisma, redis } = setup({
      customers: [{ taxId: A }, { taxId: B }],
      suppliers: [{ taxId: A }, { taxId: C }],
      lookups: [
        { gstin: A, status: 'ACTIVE', checkedAt: daysAgo(8) },
        { gstin: C, status: 'ACTIVE', checkedAt: daysAgo(20) },
      ],
    });
    const r = await service.checkDue('co', { limit: 2, now: NOW });
    expect(r).toMatchObject({ due: 3, checked: 2, refused: 0, failed: 0, remaining: 1, stopped: null });
    expect(portal.lookupGstin.mock.calls.map((c) => c[1])).toEqual([B, C]);
    expect(prisma.gstinCheckFailure.deleteMany).toHaveBeenCalledWith({ where: { companyId: 'co', gstin: B } });
    expect(redis.set).toHaveBeenCalledWith('party-gstin-check:lock:co', expect.any(String), 'PX', expect.any(Number), 'NX');
    expect(redis.eval).toHaveBeenCalled();
  });

  it('refuses a second check while one runs for the company', async () => {
    const { service, portal } = setup({ customers: [{ taxId: A }], locked: true });
    await expect(service.checkDue('co', { now: NOW })).rejects.toBeInstanceOf(ConflictException);
    expect(portal.lookupGstin).not.toHaveBeenCalled();
  });

  it('asks nothing without verified credentials, and still frees the lock', async () => {
    const { service, portal, redis } = setup({ customers: [{ taxId: A }], canCheck: false });
    const r = await service.checkDue('co', { now: NOW });
    expect(r).toMatchObject({ due: 1, checked: 0, failed: 0, remaining: 1 });
    expect(r.stopped).toContain('save and verify them');
    expect(portal.lookupGstin).not.toHaveBeenCalled();
    expect(redis.eval).toHaveBeenCalled();
  });

  it('records a GSTIN the portal refuses and goes on, so it is not asked again for a week', async () => {
    const many = Array.from({ length: 7 }, (_, i) => ({ taxId: gstin(`27AAPFU093${i}F1Z`) }));
    const { service, portal, prisma } = setup({ customers: many });
    portal.lookupGstin.mockRejectedValue(refusal('3001', 'No such GSTIN'));
    const r = await service.checkDue('co', { now: NOW });
    expect(r).toMatchObject({ due: 7, checked: 0, refused: 7, failed: 0, remaining: 0, stopped: null });
    expect(prisma.gstinCheckFailure.upsert).toHaveBeenCalledTimes(7);
    expect(prisma.gstinCheckFailure.upsert.mock.calls[0][0].create).toMatchObject({ companyId: 'co', errorCode: '3001' });
  });

  it('stops at once when the sign-in is refused or the provider is unreachable, recording nothing', async () => {
    for (const error of [refusal('AUTH-1005', 'Invalid user name or password'), refusal('NO_CREDENTIALS'), refusal('VAULT'), new BadGatewayException('the GST portal provider could not be reached')]) {
      const { service, portal, prisma } = setup({ customers: [{ taxId: A }, { taxId: B }, { taxId: C }] });
      portal.lookupGstin.mockRejectedValue(error);
      const r = await service.checkDue('co', { now: NOW });
      expect(r).toMatchObject({ checked: 0, refused: 0, failed: 1, remaining: 3 });
      expect(r.stopped).toBeTruthy();
      expect(portal.lookupGstin).toHaveBeenCalledTimes(1);
      expect(prisma.gstinCheckFailure.upsert).not.toHaveBeenCalled();
    }
  });

  it('stops after five unexpected errors in a row', async () => {
    const many = Array.from({ length: 8 }, (_, i) => ({ taxId: gstin(`27AAPFU093${i}F1Z`) }));
    const { service, portal } = setup({ customers: many });
    portal.lookupGstin.mockRejectedValue(new Error('socket hang up'));
    const r = await service.checkDue('co', { now: NOW });
    expect(r).toMatchObject({ due: 8, checked: 0, failed: 5, remaining: 8 });
    expect(r.stopped).toContain('5 errors in a row');
  });
});
