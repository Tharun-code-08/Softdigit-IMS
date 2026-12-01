import { describe, expect, it } from 'vitest';
import { closingActions } from './closing-rules';

const day = (status: 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'COMPLETED', submittedById: string | null = null, shifts: { status: 'OPEN' | 'CLOSED' }[] = []) => ({ status, submittedById, shifts });

describe('store day actions', () => {
  it('lets a writer count an open or sent-back day, and tells open shifts', () => {
    expect(closingActions(day('DRAFT', null, [{ status: 'OPEN' }, { status: 'CLOSED' }]), { id: 'u', role: 'SALES', canWrite: true })).toMatchObject({ submit: true, openShifts: 1, decide: false });
    expect(closingActions(day('REJECTED'), { id: 'u', role: 'SALES', canWrite: true }).submit).toBe(true);
    expect(closingActions(day('DRAFT'), { id: 'u', role: 'SALES', canWrite: false }).submit).toBe(false);
  });

  it('lets an owner or admin approve someone else’s count, never their own', () => {
    expect(closingActions(day('PENDING_APPROVAL', 'clerk'), { id: 'boss', role: 'OWNER', canWrite: true }).decide).toBe(true);
    expect(closingActions(day('PENDING_APPROVAL', 'boss'), { id: 'boss', role: 'OWNER', canWrite: true }).decide).toBe(false);
    expect(closingActions(day('PENDING_APPROVAL', 'clerk'), { id: 'x', role: 'SALES', canWrite: true }).decide).toBe(false);
  });

  it('completes only an approved day', () => {
    expect(closingActions(day('APPROVED'), { id: 'u', role: 'ADMIN', canWrite: true }).complete).toBe(true);
    expect(closingActions(day('COMPLETED'), { id: 'u', role: 'ADMIN', canWrite: true }).complete).toBe(false);
  });
});
