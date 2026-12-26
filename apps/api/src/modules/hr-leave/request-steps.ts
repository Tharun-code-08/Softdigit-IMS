import type { HrRequest, HrRequestStep, HrRequestStepKind, HrRequestTurn } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { PrismaService } from '../../prisma/prisma.service';
import { NO_LONGER_HERE } from '../hr-settings/rule-values';
import type { StepBefore } from './leave-writes';
import type { UnansweredDays } from './request-clock';

/** One thing that happened to a request, as the website and the app show it. */
export type StepView<Before = StepBefore> = {
  kind: HrRequestStepKind; at: string;
  /** Null for the person themself, and for the server. */
  by: string | null; as: HrRequestTurn | null; inPlaceOf: string | null; comment: string | null;
  /** MOVED: after so many days without an answer. */
  days: number | null;
  /** What the leave or the permission was until then, where that changed. */
  before: Before | null;
};
export const OLDEST_FIRST = [{ at: 'asc' as const }, { id: 'asc' as const }];
/** These keep what was asked for or decided about, which is no change. */
const NO_CHANGE: HrRequestStepKind[] = ['SENT', 'FILED', 'APPROVED', 'REJECTED'];

export function stepViews<Before = StepBefore>({ movedAt, unanswered }: Pick<HrRequest, 'movedAt' | 'unanswered'>, steps: readonly HrRequestStep[], nameOf: (id: string) => string): StepView<Before>[] {
  return steps.map(({ kind, at, byId, byAs, inPlaceOfId, waitsAs, comment, before }) => ({
    kind, at: at.toISOString(), by: kind === 'CANCELLED' ? null : byId && nameOf(byId), as: kind === 'MOVED' ? waitsAs : byAs, inPlaceOf: inPlaceOfId && nameOf(inPlaceOfId), comment,
    days: kind === 'MOVED' && movedAt?.getTime() === at.getTime() ? (unanswered as UnansweredDays | null)?.toHr ?? null : null,
    before: NO_CHANGE.includes(kind) ? null : (before as Before | null),
  }));
}
export const loginsIn = (steps: readonly Pick<HrRequestStep, 'byId' | 'inPlaceOfId'>[]): string[] => steps.flatMap(({ byId, inPlaceOfId }) => [byId, inPlaceOfId].flatMap((id) => id ?? []));

/** Also of people whose login here ended. The ids come from the company's own lines. */
export async function loginNames(prisma: PrismaService, ids: string[]): Promise<(id: string) => string> {
  const users = ids.length ? await TenantContext.runWithSystemAccess(() => prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true } })) : [];
  const byId = new Map(users.map(({ id, name }) => [id, name]));
  return (id) => byId.get(id) ?? NO_LONGER_HERE;
}
