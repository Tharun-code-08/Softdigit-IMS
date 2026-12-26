import type { PrismaService } from '../../prisma/prisma.service';
import { TOLD_ACTIONS } from './my-notices';

type Person = { employeeId: string; userId: string };
type News = Pick<PrismaService, 'hrHistory' | 'hrRequestStep' | 'hrRequest' | 'hrCorrectionRequest' | 'hrPunch'>;

/**
 * When something last happened that can bring somebody a notice: a cheap question, so that the days of a person are worked
 * out only after it. It does not say what the notice is. What only the clock brings is not here.
 */
export async function newsSince(prisma: News, companyId: string, people: Person[], since: Date): Promise<(person: Person) => Date | null> {
  const [last, after] = [new Map<string, Date>(), { gt: since }];
  /** `who`: an employee, or a login for what somebody has to decide. Null: everybody. */
  const note = (who: string | null, at: Date | null) => {
    const key = who ?? '';
    if (at && at > since && at > (last.get(key) ?? since)) last.set(key, at);
  };
  const [history, steps, waiting, corrections, checkIns] = await Promise.all([
    prisma.hrHistory.groupBy({ by: ['employeeId'], where: { companyId, createdAt: after, action: { in: TOLD_ACTIONS } }, _max: { createdAt: true } }),
    prisma.hrRequestStep.findMany({ where: { companyId, at: after }, select: { at: true, waitsForId: true, inPlaceOfId: true, request: { select: { employeeId: true } } } }),
    prisma.hrRequest.findMany({
      where: { companyId, status: 'WAITING', approverId: { in: people.map(({ userId }) => userId) }, OR: [{ receivedAt: after }, { waitingSince: after }, { remindedAt: after }] },
      select: { approverId: true, receivedAt: true, waitingSince: true, remindedAt: true },
    }),
    prisma.hrCorrectionRequest.groupBy({ by: ['employeeId'], where: { companyId, decidedAt: after }, _max: { decidedAt: true } }),
    // Somebody can have checked in late.
    prisma.hrPunch.groupBy({ by: ['employeeId'], where: { companyId, employeeId: { in: people.map(({ employeeId }) => employeeId) }, receivedAt: after, kind: 'IN' }, _max: { receivedAt: true } }),
  ]);
  // A change of a shift names nobody.
  history.forEach(({ employeeId, _max }) => note(employeeId, _max.createdAt));
  steps.forEach(({ at, waitsForId, inPlaceOfId, request }) => [request.employeeId, waitsForId, inPlaceOfId].forEach((who) => who && note(who, at)));
  waiting.forEach(({ approverId, receivedAt, waitingSince, remindedAt }) => [receivedAt, waitingSince, remindedAt].forEach((at) => note(approverId, at)));
  corrections.forEach(({ employeeId, _max }) => note(employeeId, _max.decidedAt));
  checkIns.forEach(({ employeeId, _max }) => note(employeeId, _max.receivedAt));
  return ({ employeeId, userId }) => ['', employeeId, userId].reduce<Date | null>((latest, who) => {
    const at = last.get(who) ?? null;
    return at && (!latest || at > latest) ? at : latest;
  }, null);
}
