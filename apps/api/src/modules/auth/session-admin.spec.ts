import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { passwordProblem } from '../../common/auth/password-policy';
import { AuthService } from './auth.service';
import { InviteAcceptDto } from './dto/invite-accept.dto';
import { SignupRequestDto } from './dto/signup-request.dto';
import { CreateUserDto } from '../users/dto/create-user.dto';

// B1.2: one password rule, and admins manage sessions only inside their own company.

function service(prisma: Record<string, unknown>) {
  const svc = Object.create(AuthService.prototype) as AuthService;
  (svc as unknown as { prisma: unknown }).prisma = prisma;
  return svc;
}

describe('password rule', () => {
  it.each([
    ['short', 'Ab1!', false],
    ['no symbol', 'Abcdefgh12', false],
    ['no number', 'Abcdefgh!!', false],
    ['too long', 'A1!' + 'x'.repeat(70), false],
    ['good', 'Ledger#2026', true],
  ])('%s', (_label, pw, ok) => {
    expect(passwordProblem(pw) === null).toBe(ok);
  });

  it('applies to invite acceptance, sign-up and a user created by an admin', () => {
    const weak = 'abcdefgh';
    expect(validateSync(plainToInstance(InviteAcceptDto, { token: 't', password: weak })).map((e) => e.property)).toContain('password');
    expect(validateSync(plainToInstance(InviteAcceptDto, { token: 't', password: 'Ledger#2026' }))).toHaveLength(0);
    expect(validateSync(plainToInstance(CreateUserDto, { name: 'Ann', email: 'a@x.in', roleId: 'role', password: weak })).map((e) => e.property)).toContain('password');
    const signup = validateSync(plainToInstance(SignupRequestDto, { password: 'Password12' }));
    expect(signup.find((e) => e.property === 'password')).toBeDefined();
  });
});

describe('revokeSession', () => {
  const session = (userId: string, companyId: string) => ({ userId, user: { shop: { companyId } } });

  it('revokes your own session', async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('me', 'co-1')), update } });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: false }, 's1')).resolves.toEqual({ ok: true });
    expect(update).toHaveBeenCalled();
  });

  it("lets an admin revoke a colleague's session but refuses staff", async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('other', 'co-1')), update } });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: true }, 's1')).resolves.toEqual({ ok: true });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: false }, 's1')).rejects.toBeInstanceOf(ForbiddenException);
  });

  it("answers not found for another company's session, even to an admin", async () => {
    const update = jest.fn();
    const svc = service({ session: { findUnique: jest.fn().mockResolvedValue(session('other', 'co-2')), update } });
    await expect(svc.revokeSession({ id: 'me', companyId: 'co-1', isAdmin: true }, 's1')).rejects.toBeInstanceOf(NotFoundException);
    expect(update).not.toHaveBeenCalled();
  });
});

describe('revokeAllForUser', () => {
  it('only revokes users of the same company', async () => {
    const updateMany = jest.fn().mockResolvedValue({ count: 2 });
    const findUnique = jest.fn().mockResolvedValue({ shop: { companyId: 'co-2' } });
    const svc = service({ user: { findUnique }, session: { updateMany } });
    await expect(svc.revokeAllForUser('u2', 'co-1')).rejects.toBeInstanceOf(NotFoundException);
    expect(updateMany).not.toHaveBeenCalled();
    findUnique.mockResolvedValue({ shop: { companyId: 'co-1' } });
    await expect(svc.revokeAllForUser('u2', 'co-1')).resolves.toEqual({ revoked: 2 });
  });
});

describe('securityOverview', () => {
  it("lists the company's active users with two-step status and live sessions", async () => {
    const findMany = jest.fn().mockResolvedValue([
      { id: 'u1', name: 'Asha', email: 'a@x.in', mfaEnabled: false, lastLoginAt: null, role: { name: RoleName.ACCOUNTANT }, sessions: [{ id: 's1' }] },
    ]);
    const svc = service({
      user: { findMany },
      companySetting: { findMany: jest.fn().mockResolvedValue([]) },
      journalEntry: { groupBy: jest.fn().mockResolvedValue([]) },
      approvalRequest: { groupBy: jest.fn().mockResolvedValue([]) },
    });
    const result = await svc.securityOverview('co-1');
    expect(result.policy).toEqual({ idleTimeoutHours: 12, maxSessionsPerUser: 0 });
    expect(result.soleOperator).toBeNull();
    expect(findMany.mock.calls[0][0].where).toEqual({ isActive: true, shop: { companyId: 'co-1' } });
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
      user: { findUnique: jest.fn().mockResolvedValue({ shop: { companyId: 'co-1' } }) },
      companySetting: { findMany: jest.fn().mockResolvedValue([{ key: 'security.maxSessionsPerUser', value: '2' }]) },
      session: { findMany: jest.fn().mockResolvedValue([{ id: 'newer' }, { id: 'older' }, { id: 'oldest' }]), updateMany },
    });
    await (svc as unknown as { enforceSessionLimit: (u: string, k: string) => Promise<void> }).enforceSessionLimit('u1', 'just-made');
    expect(updateMany).toHaveBeenCalledWith({ where: { id: { in: ['older', 'oldest'] } }, data: { revokedAt: expect.any(Date) } });
  });
  it('does nothing with no limit', async () => {
    const findMany = jest.fn();
    const svc = service({
      user: { findUnique: jest.fn().mockResolvedValue({ shop: { companyId: 'co-1' } }) },
      companySetting: { findMany: jest.fn().mockResolvedValue([]) },
      session: { findMany },
    });
    await (svc as unknown as { enforceSessionLimit: (u: string, k: string) => Promise<void> }).enforceSessionLimit('u1', 'just-made');
    expect(findMany).not.toHaveBeenCalled();
  });
});
