import type { PrismaService } from '../../prisma/prisma.service';
import { ruleOn, type RuleLine } from '../hr-settings/company-rules';
import { waitingFor } from './team.service';

export type TeamApprovals = { kinds: ('LEAVE' | 'CORRECTION')[]; waiting: number };

/** What somebody decides in the HR app, and how much waits for them. Null: nothing, because they lead nobody and are no Owner. */
export async function teamApprovals(prisma: Pick<PrismaService, 'hrRequest'>, { companyId, userId, isOwner, leads }: { companyId: string; userId: string; isOwner: boolean; leads: number }, settings: readonly RuleLine[], today: Date): Promise<TeamApprovals | null> {
  if (!isOwner && !leads) return null;
  const waiting = await prisma.hrRequest.groupBy({ by: ['kind'], where: { companyId, ...waitingFor({ userId, isOwner }) }, _count: { _all: true } });
  // The Owner gets what nobody else can decide, and a manager can have one from before the setting changed.
  const has = (kind: 'LEAVE' | 'CORRECTION') => isOwner || waiting.some((one) => one.kind === kind) || ruleOn(settings, kind === 'LEAVE' ? 'DECIDES_LEAVE' : 'DECIDES_CORRECTION', today) !== 'HR_ONLY';
  return { kinds: (['LEAVE', 'CORRECTION'] as const).filter(has), waiting: waiting.reduce((sum, { _count }) => sum + _count._all, 0) };
}
