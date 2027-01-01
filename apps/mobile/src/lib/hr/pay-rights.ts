import { recordRights } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import type { HrRights } from '@/lib/hr/hr-rights';
import type { AuthUser } from '@/store/authStore';

/**
 * What somebody may see and do in payroll, from the rights the server lists (lib/hr/hr-rights). Where an answer of the server says it too,
 * such as `mayChange`, `mayDecide` or the `actions` of a run, that counts.
 */
export type PayRights = {
  /** Sees pay. That of somebody whose pay the Owner has hidden the server leaves out. */
  sees: boolean;
  /** Types, prepares and pays. False once the plan has ended, when everything can only be read. */
  changes: boolean;
  /** Files with bank, PF or ESI numbers also need the right to private details. */
  takesFiles: boolean;
  isOwner: boolean;
  /** Only these two are told what is proposed about PF, ESI and tax. */
  isOwnerOrHr: boolean;
  readOnly: boolean;
};
type Login = Pick<AuthUser, 'id' | 'role'> | null;

export function payRights({ holds, isOwnerOrHr }: Pick<HrRights, 'holds' | 'isOwnerOrHr'>, login: Login, readOnly: boolean): PayRights {
  const sees = holds('payroll:read');
  return { sees, changes: holds('payroll:manage') && !readOnly, takesFiles: sees && holds('employee:private'), isOwner: login?.role === 'OWNER', isOwnerOrHr, readOnly };
}

/** The same about the pay of one person, whose record is loaded. */
export type PayRightsOfPerson = {
  sees: boolean;
  /** Bank details. */
  seesAccounts: boolean;
  changes: boolean;
  /** The own pay, which only the Owner changes. */
  isOwn: boolean;
  /** The Owner has hidden it from whoever is signed in. */
  isHidden: boolean;
};
export function payRightsOf(employee: Employee, rights: HrRights, login: Login, readOnly: boolean): PayRightsOfPerson {
  const { isOwn, isPayHidden, canSeePay, canSeeBank } = recordRights(employee, rights, login);
  return { sees: canSeePay, seesAccounts: canSeeBank, changes: payRights(rights, login, readOnly).changes && canSeePay && !isOwn, isOwn, isHidden: isPayHidden };
}
