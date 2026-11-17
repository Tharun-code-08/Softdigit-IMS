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
    const svc = service({ user: { findMany } });
    const result = await svc.securityOverview('co-1');
    expect(findMany.mock.calls[0][0].where).toEqual({ isActive: true, shop: { companyId: 'co-1' } });
    expect(result.users[0]).toMatchObject({ role: RoleName.ACCOUNTANT, mfaEnabled: false, mfaRequired: true, sessions: [{ id: 's1' }] });
  });
});
