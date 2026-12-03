import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { passwordProblem } from '../../common/auth/password-policy';
import { AuthService } from './auth.service';
import { InviteAcceptDto } from './dto/invite-accept.dto';
import { CreateUserDto } from '../users/dto/create-user.dto';

// B1.2: one password rule, and admins manage sessions only inside their own company.

function service(prisma: Record<string, unknown>) {
  const svc = Object.create(AuthService.prototype) as AuthService;
  (svc as unknown as { prisma: unknown }).prisma = { trustedAppDevice: { updateMany: jest.fn() }, stepUpDevice: { deleteMany: jest.fn() }, ...prisma };
  return svc;
}

describe('password rule', () => {
  // ASVS 5.0 V6.2.5: no composition rules; details in common/auth/password-policy.spec.ts.
  it.each([
    ['short', 'Ab1!', false],
    ['letters only is fine', 'Ledgerofshop', true],
    ['no symbol is fine', 'Abcdefgh12', true],
    ['too long', 'A1!' + 'x'.repeat(70), false],
    ['common', 'qwertyuiop', false],
    ['good', 'Ledger#2026', true],
  ])('%s', (_label, pw, ok) => {
    expect(passwordProblem(pw) === null).toBe(ok);
  });

  it('applies to invite acceptance and a user created by an admin', () => {
    const weak = 'abcdefgh';
    expect(validateSync(plainToInstance(InviteAcceptDto, { token: 't', password: weak })).map((e) => e.property)).toContain('password');
    expect(validateSync(plainToInstance(InviteAcceptDto, { token: 't', password: 'Ledger#2026' }))).toHaveLength(0);
    expect(validateSync(plainToInstance(CreateUserDto, { name: 'Ann', email: 'a@x.in', roleId: 'role', password: weak })).map((e) => e.property)).toContain('password');
  });

  it('reports one clear message per problem', () => {
    const errors = (password: string) =>
      validateSync(plainToInstance(InviteAcceptDto, { token: 't', password })).flatMap((e) => Object.values(e.constraints ?? {}));
    expect(errors('basketball')).toEqual([expect.stringMatching(/too common/)]);
    expect(errors('short')).toEqual([expect.stringMatching(/at least 10 characters/)]);
    expect(errors('correct horse battery staple')).toEqual([]);
  });

  it('refuses the email address as the password when the DTO carries it', () => {
    const dto = { name: 'Ann', email: 'ann.sharma@example.in', roleId: 'role', password: 'ann.sharma@example.in' };
    expect(validateSync(plainToInstance(CreateUserDto, dto)).map((e) => e.property)).toContain('password');
    expect(validateSync(plainToInstance(CreateUserDto, { ...dto, password: 'Ann.Sharma' })).map((e) => e.property)).toContain('password');
    expect(validateSync(plainToInstance(CreateUserDto, { ...dto, password: 'Ledger#2026' }))).toHaveLength(0);
  });
});

describe('revokeSession', () => {
  const session = (userId: string, companyId: string | null) => ({ userId, activeCompanyId: companyId });
  /** The person's most recently used membership is in `companyId`. */
  const lastUsedIn = (companyId: string | null) => ({ findFirst: jest.fn().mockResolvedValue(companyId ? { companyId } : null) });

  it('revokes your own session', async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('me', 'co-1')), update }, companyMembership: lastUsedIn('co-1') });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: false }, 's1')).resolves.toEqual({ ok: true });
    expect(update).toHaveBeenCalled();
  });

  it("lets an admin revoke a colleague's session but refuses staff", async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('other', 'co-1')), update }, companyMembership: lastUsedIn('co-1') });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: true }, 's1')).resolves.toEqual({ ok: true });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: false }, 's1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("judges a session by the company it works in, not the person's last-used one", async () => {
    const update = jest.fn();
    // The person last used co-2, but this session works in co-1.
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('other', 'co-1')), update }, companyMembership: lastUsedIn('co-2') });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: true }, 's1')).resolves.toEqual({ ok: true });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-2', isAdmin: true }, 's1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it("a session without a company belongs to the person's last-used one", async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('other', null)), update }, companyMembership: lastUsedIn('co-1') });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: true }, 's1')).resolves.toEqual({ ok: true });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-2', isAdmin: true }, 's1')).rejects.toBeInstanceOf(NotFoundException);
  });

  it("answers not found for another company's session, even to an admin", async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('other', 'co-2')), update }, companyMembership: lastUsedIn('co-2') });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: true }, 's1')).rejects.toBeInstanceOf(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('revokeAllForUser', () => {
  const lastUsedIn = (companyId: string) => ({ findFirst: jest.fn().mockResolvedValue({ companyId }) });

  it('only revokes members of the same company', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const findFirst = jest.fn().mockResolvedValue(null); // not a member of co-1
    const svc = service({ user: { findFirst }, session: { updateMany }, companyMembership: lastUsedIn('co-1') });
    await expect(svc.revokeAllForUser('u2', 'co-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    findFirst.mockResolvedValue({ id: 'u2' });
    await expect(svc.revokeAllForUser('u2', 'co-1')).resolves.toEqual({ revoked: 2 });
    expect(findFirst.mock.calls[0][0].where).toEqual(expect.objectContaining({ id: 'u2', memberships: { some: expect.objectContaining({ companyId: 'co-1' }) } }));
    // co-1 is their last-used company, so their company-less sessions go too.
    expect(updateMany).toHaveBeenCalledWith({ where: { userId: 'u2', revokedAt: null, OR: [{ activeCompanyId: 'co-1' }, { activeCompanyId: null }] }, data: { revokedAt: expect.any(Date) } });
  });

  it("ends only the sessions working in the admin's company", async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 1 });
    // A member of co-1 whose last-used workspace is co-2: their co-2 sessions are not this admin's.
    const svc = service({ user: { findFirst: jest.fn().mockResolvedValue({ id: 'u2' }) }, session: { updateMany }, companyMembership: lastUsedIn('co-2') });
    await svc.revokeAllForUser('u2', 'co-1');
    expect(updateMany).toHaveBeenCalledWith({ where: { userId: 'u2', revokedAt: null, OR: [{ activeCompanyId: 'co-1' }] }, data: { revokedAt: expect.any(Date) } });
  });
});

describe('securityOverview', () => {
  it("lists the company's active users with two-step status and live sessions", async () => {
    const findMany = jest.fn().mockResolvedValue([
      // Last-used role VIEWER elsewhere; ACCOUNTANT in co-1 (their membership here).
      { id: 'u1', name: 'Asha', email: 'a@x.in', mfaEnabled: false, lastLoginAt: null, role: { name: RoleName.VIEWER }, memberships: [{ role: { name: RoleName.ACCOUNTANT } }], sessions: [{ id: 's1' }] },
    ]);
    const svc = service({
      user: { findMany },
      companySetting: { findMany: jest.fn().mockResolvedValue([]) },
      journalEntry: { groupBy: jest.fn().mockResolvedValue([]) },
      approvalRequest: { groupBy: jest.fn().mockResolvedValue([]) },
    });
    const result = await svc.securityOverview('co-1');
    expect(result.policy).toEqual({ idleTimeoutHours: 0, maxSessionsPerUser: 0 });
    expect(result.soleOperator).toBeNull();
    expect(findMany.mock.calls[0][0].where).toEqual({ isActive: true, memberships: { some: { companyId: 'co-1', status: 'ACTIVE' } } });
    expect(result.users[0]).toMatchObject({ role: RoleName.ACCOUNTANT, mfaEnabled: false, mfaRequired: true, sessions: [{ id: 's1' }] });
  });
});

describe('separationOfDuties', () => {
  const svcWith = (posters: unknown[], approvers: unknown[]) =>
    service({
      journalEntry: { groupBy: jest.fn().mockResolvedValue(posters) },
      approvalRequest: { groupBy: jest.fn().mockResolvedValue(approvers) },
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'u1', name: 'Owner' }) },
    });
  it('names the one person who posted every journal and decided every approval', async () => {
    const svc = svcWith([{ createdById: 'u1', _count: { _all: 40 } }], [{ assignedTo: 'u1', _count: { _all: 6 } }]);
    await expect(svc.separationOfDuties('co-1')).resolves.toEqual({ userId: 'u1', name: 'Owner', journals: 40, approvals: 6 });
  });
  it('is quiet when duties are shared or there is nothing to judge', async () => {
    await expect(svcWith([{ createdById: 'u1', _count: { _all: 4 } }], [{ assignedTo: 'u2', _count: { _all: 2 } }]).separationOfDuties('co-1')).resolves.toBeNull();
    await expect(svcWith([{ createdById: 'u1', _count: { _all: 4 } }, { createdById: 'u2', _count: { _all: 1 } }], [{ assignedTo: 'u1', _count: { _all: 2 } }]).separationOfDuties('co-1')).resolves.toBeNull();
    await expect(svcWith([], []).separationOfDuties('co-1')).resolves.toBeNull();
  });
});

describe('session limit', () => {
  it("signs out the person's least recently used sessions beyond the limit", async () => {
    const updateMany = jest.fn();
    const svc = service({
      companySetting: { findMany: jest.fn().mockResolvedValue([{ key: 'security.maxSessionsPerUser', value: '2' }]) },
      session: { findMany: jest.fn().mockResolvedValue([{ id: 'newer' }, { id: 'older' }, { id: 'oldest' }]), updateMany },
    });
    await (svc as unknown as { enforceSessionLimit: (u: string, k: string, c: string) => Promise<void> }).enforceSessionLimit('u1', 'just-made', 'co-1');
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['older', 'oldest'] } }, data: { revokedAt: expect.any(Date) } });
  });
  it('does nothing with no limit', async () => {
    const findMany = jest.fn();
    const svc = service({
      companySetting: { findMany: jest.fn().mockResolvedValue([]) },
      session: { findMany },
    });
    await (svc as unknown as { enforceSessionLimit: (u: string, k: string, c: string) => Promise<void> }).enforceSessionLimit('u1', 'just-made', 'co-1');
    expect(findMany).not.toHaveBeenCalled();
  });
});
