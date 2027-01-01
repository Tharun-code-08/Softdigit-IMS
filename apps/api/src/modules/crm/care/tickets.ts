import type { Prisma } from '@prisma/client';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { afterWorkingMinutes } from '../automations/working-hours';
import type { CrmSetup, Priority } from '../setup/crm-setup.schema';

type Tx = Prisma.TransactionClient;

/** What a ticket of the service desk is about. Without the desk everything is a complaint. */
export const TICKET_KINDS = { COMPLAINT: 'Complaint', QUESTION: 'Question', REPAIR: 'Repair', RETURN: 'Return or exchange', DELIVERY: 'Delivery', OTHER: 'Something else' } as const;
export type TicketKind = keyof typeof TICKET_KINDS;

/** By when a ticket has to be solved, or null while the service desk is off. */
export async function deadline(db: Tx, setup: CrmSetup, companyId: string, priority: Priority, from: Date): Promise<Date | null> {
  if (!setup.features.serviceDesk) return null;
  return afterWorkingMinutes(from, setup.service.hours[priority] * 60, setup.workingHours, await companyTimeZone(db, companyId));
}

/** Writes a ticket down with the company's next number. The only place that does, so that no two get the same one. */
export async function makeTicket(tx: Tx, setup: CrmSetup, data: Omit<Prisma.CrmComplaintUncheckedCreateInput, 'number' | 'dueAt' | 'priority'> & { priority?: Priority }, now = new Date()) {
  const { companyId, priority = 'NORMAL' } = data;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`crm-ticket:${companyId}`}, 0))`;
  const last = await tx.crmComplaint.aggregate({ where: { companyId }, _max: { number: true } });
  return tx.crmComplaint.create({ data: { ...data, priority, number: (last._max.number ?? 0) + 1, dueAt: await deadline(tx, setup, companyId, priority, now) } });
}

/** What changes when a solved ticket is opened again: its time starts anew, and a late one is raised again. */
export async function openedAgain(db: Tx, setup: CrmSetup, ticket: { companyId: string; priority: string }, now = new Date()) {
  return { solvedAt: null, openedAt: now, raisedAt: null, dueAt: await deadline(db, setup, ticket.companyId, ticket.priority as Priority, now) };
}

/** Which ticket a question "was it solved?" is about, and when it was solved: `<id>:<milliseconds>`. */
export function askedTicket(sourceKey: string): { id: string; solvedAt: number } {
  const [id, at] = sourceKey.split(':');
  return { id: id!, solvedAt: Number(at) };
}
