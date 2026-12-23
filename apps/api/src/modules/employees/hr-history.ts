import type { Prisma } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';

export type HrAction =
  | 'EMPLOYEE_ADDED' | 'EMPLOYEE_CHANGED' | 'NUMBER_SHOWN'
  | 'PAY_SET' | 'PAY_ENDED' | 'PAY_TAKEN_OUT' | 'COMPONENT_CHANGED'
  | 'PAYSLIP_LINE_ADDED' | 'PAYSLIP_LINE_REMOVED'
  | 'RUN_REVIEW' | 'RUN_APPROVED' | 'RUN_RETURNED' | 'RUN_PAID';

export type HrChange = { field: string; from?: string | null; to?: string | null };

/**
 * Keeps a change to staff or pay. In the same transaction as the change, so neither exists without the other. Salary
 * amounts belong here and not in the audit log: this table is read only by HR code, which checks payroll:read. Bank and
 * ID numbers must be masked by the caller.
 */
export async function recordHrChange(
  tx: Prisma.TransactionClient,
  user: RequestUser,
  entry: { action: HrAction; employeeId?: string; runId?: string; changes: HrChange[]; reason?: string },
) {
  await tx.hrHistory.create({ data: { ...entry, companyId: requireCompanyId(user), actorId: user.id } });
}

const asText = (value: unknown): string | null => {
  if (value === null || value === undefined || value === '') return null;
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
};

/** The named fields that differ between two versions of a record. */
export function changedFields<T extends object>(before: Partial<T>, after: Partial<T>, fields: readonly (keyof T & string)[]): HrChange[] {
  return fields.flatMap((field) => {
    const [from, to] = [asText(before[field]), asText(after[field])];
    return from === to ? [] : [{ field, from, to }];
  });
}
