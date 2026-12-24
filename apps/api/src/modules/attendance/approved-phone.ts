import type { Prisma } from '@prisma/client';

/**
 * Notes on the check-ins of a new phone that it is approved, so their mark NEW_PHONE goes. Kept with them and not read from
 * the phone: it can be signed out later, and it is forgotten when the login is taken off the employee. In the transaction of
 * the approval, with the employee locked, as when a check-in arrives.
 */
export async function noteApprovedPhone(tx: Pick<Prisma.TransactionClient, 'hrPunch'>, phone: { companyId: string; employeeId: string; deviceId: string }, at: Date): Promise<void> {
  const { companyId, employeeId, deviceId } = phone;
  await tx.hrPunch.updateMany({ where: { companyId, employeeId, deviceId, marks: { has: 'NEW_PHONE' }, phoneApprovedAt: null }, data: { phoneApprovedAt: at } });
}
