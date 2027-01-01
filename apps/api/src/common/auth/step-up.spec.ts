import type { ExecutionContext } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { ApprovalType } from '@prisma/client';
import { assertStepUp, RequireStepUp, signStepUpPass, StepUpGuard, StepUpRequiredException, stepUpPassValid } from './step-up';
import { ApprovalController } from '../../modules/approvals/approvals.controller';

const SECRET = 'unit-test-jwt-secret';
const config = { getOrThrow: () => SECRET, get: () => SECRET } as unknown as ConfigService;
const jwt = new JwtService();
const access = (claims: Record<string, unknown>) => `Bearer ${jwt.sign({ sub: 'u1', ...claims }, { secret: SECRET, expiresIn: 60 })}`;

class Routes {
  @RequireStepUp()
  sensitive() {}
  plain() {}
}

function context(handler: keyof Routes, headers: Record<string, unknown>): ExecutionContext {
  return {
    getHandler: () => Routes.prototype[handler],
    getClass: () => Routes,
    switchToHttp: () => ({ getRequest: () => ({ headers }) }),
  } as unknown as ExecutionContext;
}

describe('step-up passes and the guard (mobile A10)', () => {
  const guard = new StepUpGuard(new Reflector(), config);

  it('a pass is good only for its person and phone, and is not an access token', () => {
    const { token } = signStepUpPass(config, 'u1', 'phone-1');
    expect(stepUpPassValid(config, token, 'u1', 'phone-1')).toBe(true);
    expect(stepUpPassValid(config, token, 'u1', 'phone-2')).toBe(false);
    expect(stepUpPassValid(config, token, 'u2', 'phone-1')).toBe(false);
    expect(stepUpPassValid(config, 'garbage', 'u1', 'phone-1')).toBe(false);
    expect(stepUpPassValid(config, undefined, 'u1', 'phone-1')).toBe(false);
    // Signed with a derived key: the raw JWT secret does not verify it.
    expect(() => jwt.verify(token, { secret: SECRET })).toThrow();
    // An access token is never a pass.
    expect(stepUpPassValid(config, access({ dev: 'phone-1' }).slice(7), 'u1', 'phone-1')).toBe(false);
  });

  it('marked routes: phone sessions need the pass; website tokens and unmarked routes do not', () => {
    const phone = access({ dev: 'phone-1' });
    expect(() => guard.canActivate(context('sensitive', { authorization: phone }))).toThrow(StepUpRequiredException);
    const { token } = signStepUpPass(config, 'u1', 'phone-1');
    expect(guard.canActivate(context('sensitive', { authorization: phone, 'x-step-up': token }))).toBe(true);
    expect(() => guard.canActivate(context('sensitive', { authorization: access({ dev: 'phone-2' }), 'x-step-up': token }))).toThrow(StepUpRequiredException);
    expect(guard.canActivate(context('sensitive', { authorization: access({}) }))).toBe(true);
    expect(guard.canActivate(context('sensitive', {}))).toBe(true);
    expect(guard.canActivate(context('sensitive', { authorization: 'Bearer not-a-token' }))).toBe(true);
    expect(guard.canActivate(context('plain', { authorization: phone }))).toBe(true);
  });

  it('reads the sign-in header as the auth guard does', () => {
    const token = access({ dev: 'phone-1' }).slice('Bearer '.length);
    for (const authorization of [`bearer ${token}`, `BEARER ${token}`, `Bearer   ${token}`]) {
      expect(() => guard.canActivate(context('sensitive', { authorization }))).toThrow(StepUpRequiredException);
    }
  });

  it('the conditional check follows the same rule', () => {
    expect(() => assertStepUp(config, {}, { id: 'u1', appDeviceId: 'phone-1' })).toThrow(StepUpRequiredException);
    expect(() => assertStepUp(config, { 'x-step-up': signStepUpPass(config, 'u1', 'phone-1').token }, { id: 'u1', appDeviceId: 'phone-1' })).not.toThrow();
    expect(() => assertStepUp(config, {}, { id: 'u1' })).not.toThrow();
  });

  it('approvals from the phone: money and stock approvals need the pass, others do not', async () => {
    const approvalService = { getApproval: jest.fn(), approve: jest.fn().mockResolvedValue({ ok: true }) };
    const controller = new ApprovalController(approvalService as never, config);
    const phoneUser = { id: 'u1', appDeviceId: 'phone-1', companyId: 'co-1', role: 'OWNER', permissions: [] } as never;
    for (const type of [ApprovalType.JOURNAL_ENTRY, ApprovalType.PAYMENT_ENTRY, ApprovalType.INVENTORY_ADJUSTMENT]) {
      approvalService.getApproval.mockResolvedValueOnce({ approvalType: type });
      await expect(controller.approveApproval('a1', {} as never, phoneUser, { headers: {} })).rejects.toThrow(StepUpRequiredException);
    }
    approvalService.getApproval.mockResolvedValueOnce({ approvalType: ApprovalType.MATERIAL_REQUEST });
    await expect(controller.approveApproval('a1', {} as never, phoneUser, { headers: {} })).resolves.toEqual({ ok: true });
    approvalService.getApproval.mockResolvedValueOnce({ approvalType: ApprovalType.JOURNAL_ENTRY });
    const pass = signStepUpPass(config, 'u1', 'phone-1').token;
    await expect(controller.approveApproval('a1', {} as never, phoneUser, { headers: { 'x-step-up': pass } })).resolves.toEqual({ ok: true });
    // Website sessions: no lookup, no pass.
    approvalService.getApproval.mockClear();
    await controller.approveApproval('a1', {} as never, { id: 'u1', companyId: 'co-1', role: 'OWNER', permissions: [] } as never, { headers: {} });
    expect(approvalService.getApproval).not.toHaveBeenCalled();
  });
});
