import type { Prisma } from '@prisma/client';
import type { HrRules } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import type { OwedDto } from './advances.dto';
import { inList, isOwedToldTo, leftOf, OWED_ROW, shownOwed } from './advances.view';

/** `lastDay`: null for somebody who works here, whose advance no month that is still to be paid takes a cut of. */
export type OpenDebt = Pick<OwedDto, 'id' | 'kind' | 'month' | 'part' | 'givenOn' | 'left'> & { employee: { id: string; name: string }; lastDay: string | null };

/** What no monthly run takes by itself any more: everything that somebody who has left still owes, and an advance without a next cut. As this reader may know it. */
export async function loadOpenDebts(db: Prisma.TransactionClient, user: RequestUser, rules: HrRules, companyId: string, today: Date): Promise<OpenDebt[]> {
  const rows = await db.hrOwed.findMany({ where: { companyId, OR: [{ kind: 'ADVANCE' }, { employee: { exitDate: { lt: today } } }] }, include: OWED_ROW });
  const told = rows.filter((row) => isOwedToldTo(user, row) && leftOf(row).gt(0));
  const debts = (await shownOwed(db, user, rules, companyId, told, today)).sort(inList);
  return debts
    .filter(({ kind, lastDay, nextCut }) => lastDay || (kind === 'ADVANCE' && !nextCut))
    .map(({ id, employee, kind, month, part, givenOn, left, lastDay }) => ({ id, employee: { id: employee.id, name: employee.name }, kind, month, part, givenOn, left, lastDay }));
}
