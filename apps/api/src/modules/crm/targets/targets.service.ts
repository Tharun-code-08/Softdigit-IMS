import { BadRequestException, ForbiddenException, Injectable } from '@nestjs/common';
import { AuditAction, CrmStageKind, Prisma, type CrmTarget } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { DEFAULT_TIME_ZONE, businessDate, startOfDayIn } from '../../../common/utils/business-date';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { ledPeople } from '../../crm-groups/teams';
import { type CrmScope, managesShop, seesLine, visibleDeals, visibleLeads, visibleTargets } from '../access/crm-access';
import { assignees } from '../leads/lead-assignment';
import { LeadsService } from '../leads/leads.service';
import { LIMITS, timed } from '../report-builder/report-limits';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { NOTHING, NO_TARGET, addReached, addTarget, expectedWithin, figures, firstOf, together, type Line, type Reached, type Target } from './target-math';
import type { SetTargetsDto, TargetLineDto } from './targets.dto';

const TOO_SLOW = 'The figures of this month take too long to count.';
const DAY = 86_400_000;
const dayText = (date: Date) => date.toISOString().slice(0, 10);

const targetOf = (row: CrmTarget): Target => ({ wonValue: row.wonValue?.toNumber() ?? null, dealsWon: row.dealsWon, newLeads: row.newLeads, calls: row.calls, callsADay: row.callsADay });
/** As it was typed: nothing and zero are both no target. */
const typed = (line: TargetLineDto) => ({ wonValue: line.wonValue || null, dealsWon: line.dealsWon || null, newLeads: line.newLeads || null, calls: line.calls || null, callsADay: line.callsADay || null });

export const chanceIn = (setup: Pick<CrmSetup, 'pipelines'>, pipelineKey: string, stageKey: string): number => setup.pipelines.find((one) => one.key === pipelineKey)?.stages.find((one) => one.key === stageKey)?.chance ?? 0;

/**
 * Targets of a month for each person, and what they reached (#1173). A target is of a person in one shop, so that who
 * manages a shop sets it for that shop only, and the figures beside it are counted over the same shop. Deals count for
 * whoever owns them now, calls for whoever made them.
 */
@Injectable()
export class TargetsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  // ── setting them ──────────────────────────────────────────────────────────

  async of(user: RequestUser, shopId: string, month: string) {
    const scope = await this.managed(user, shopId);
    const [people, rows] = await Promise.all([
      assignees(this.prisma, scope.companyId, shopId),
      this.prisma.crmTarget.findMany({ where: { companyId: scope.companyId, shopId, month: { in: [firstOf(month), firstOf(month, -1)].map((day) => new Date(day)) } }, include: { user: { select: { name: true, email: true } } } }),
    ]);
    const ofMonth = (first: string) => new Map(rows.filter((row) => dayText(row.month) === first).map((row) => [row.userId, targetOf(row)]));
    const [now, before] = [ofMonth(firstOf(month)), ofMonth(firstOf(month, -1))];
    // Somebody who no longer works here keeps their line while it has figures, so that it can be taken away.
    const gone = rows.filter((row) => now.has(row.userId) && !people.some((one) => one.id === row.userId)).map((row) => ({ id: row.userId, name: row.user?.name ?? row.user?.email ?? 'Somebody who left' }));
    const everybody = [...people, ...new Map(gone.map((one) => [one.id, one])).values()];
    return { month, shopId, people: everybody.map((one) => ({ ...one, target: now.get(one.id) ?? null, before: before.get(one.id) ?? null })) };
  }

  async set(user: RequestUser, { shopId, month, people }: SetTargetsDto) {
    const scope = await this.managed(user, shopId);
    const key = { companyId: scope.companyId, shopId, month: new Date(firstOf(month)) };
    const lines = people.map((line) => ({ userId: line.userId, data: typed(line) }));
    const wanted = lines.filter((line) => Object.values(line.data).some((one) => one !== null));
    const able = new Set((await assignees(this.prisma, scope.companyId, shopId)).map((one) => one.id));
    const held = new Set((await this.prisma.crmTarget.findMany({ where: key, select: { userId: true } })).map((one) => one.userId));
    if (wanted.some((line) => !able.has(line.userId) && !held.has(line.userId))) throw new BadRequestException('A target names somebody who does not work with the leads of this shop');
    await this.prisma.$transaction(async (tx) => {
      for (const { userId, data } of wanted) {
        await tx.crmTarget.upsert({ where: { companyId_shopId_userId_month: { ...key, userId } }, create: { ...key, userId, ...data, setById: user.id }, update: { ...data, setById: user.id } });
      }
      const empty = lines.filter((line) => !wanted.includes(line)).map((line) => line.userId);
      if (empty.length > 0) await tx.crmTarget.deleteMany({ where: { ...key, userId: { in: empty } } });
    }, { timeout: 30_000 });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_target', entityId: shopId, metadata: { month, people: wanted.length } });
    return this.of(user, shopId, month);
  }

  /** The same answer for a shop of another company and one the person does not manage. */
  private async managed(user: RequestUser, shopId: string): Promise<CrmScope> {
    const { scope } = await this.leads.open(user);
    if (!managesShop(scope, shopId) || !(await this.prisma.shop.count({ where: { id: shopId, companyId: scope.companyId } }))) throw new ForbiddenException('You do not manage this shop');
    return scope;
  }

  // ── what was reached ──────────────────────────────────────────────────────

  async performance(user: RequestUser, asked?: string) {
    const { scope, setup } = await this.leads.open(user);
    const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const today = dayText(businessDate(new Date(), timeZone));
    const month = asked ?? today.slice(0, 7);
    const { lines, undated } = await this.lines(scope, setup, month, today, timeZone);
    const ids = [...lines.keys()];
    const names = new Map((await this.prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    const all = [...lines.values()];
    return {
      month,
      running: month === today.slice(0, 7),
      deals: setup.features.deals,
      people: all.map((line) => ({ id: line.userId, name: names.get(line.userId) ?? 'Somebody who left', me: line.userId === scope.userId, ...figures(line) })).sort((a, b) => b.wonValue.now - a.wonValue.now || a.name.localeCompare(b.name)),
      teams: await this.teams(scope, all),
      total: together(all),
      /** Open deals without an expected date: no month counts them. */
      undated,
    };
  }

  /** How many calls this person made today, beside the goal somebody set for them. */
  async today(user: RequestUser): Promise<{ made: number; goal: number | null }> {
    const { scope } = await this.leads.open(user);
    const timeZone = (await companyTimeZone(this.prisma, scope.companyId)) ?? DEFAULT_TIME_ZONE;
    const day = dayText(businessDate(new Date(), timeZone));
    const rows = await this.prisma.crmTarget.findMany({ where: { AND: [visibleTargets(scope), { userId: scope.userId, month: new Date(firstOf(day)) }] } });
    const goal = rows.map(targetOf).reduce(addTarget, NO_TARGET).callsADay;
    if (goal === null) return { made: 0, goal };
    return { made: await this.prisma.crmActivity.count({ where: { companyId: scope.companyId, type: 'CALL', createdById: scope.userId, createdAt: { gte: startOfDayIn(day, timeZone) }, lead: { deletedAt: null } } }), goal };
  }

  /** One line for each person the reader may see, over the shops where they may see them. */
  private async lines(scope: CrmScope, setup: CrmSetup, month: string, today: string, timeZone: string): Promise<{ lines: Map<string, Line>; undated: number }> {
    const [first, next] = [firstOf(month), firstOf(month, 1)];
    const during = { gte: startOfDayIn(first, timeZone), lt: startOfDayIn(next, timeZone) };
    const day = { from: startOfDayIn(today, timeZone), to: startOfDayIn(dayText(new Date(Date.parse(today) + DAY)), timeZone) };
    const window = setup.features.deals ? expectedWithin(first, first, today) : null;
    const open = { stageKind: CrmStageKind.OPEN, ownerId: { not: null } };
    const found = await timed(this.prisma, LIMITS.timeoutMs, async (tx) => ({
      targets: await tx.crmTarget.findMany({ where: { AND: [visibleTargets(scope), { month: new Date(first) }] } }),
      leads: await tx.crmLead.groupBy({ by: ['ownerId', 'shopId'], where: { AND: [visibleLeads(scope), { createdAt: during, ownerId: { not: null } }] }, _count: { _all: true } }),
      won: setup.features.deals ? await tx.crmDeal.groupBy({ by: ['ownerId', 'shopId'], where: { AND: [visibleDeals(scope), { stageKind: CrmStageKind.WON, closedAt: during, ownerId: { not: null } }] }, _count: { _all: true }, _sum: { value: true } }) : [],
      open: window ? await tx.crmDeal.groupBy({ by: ['ownerId', 'shopId', 'pipelineKey', 'stageKey'], where: { AND: [visibleDeals(scope), { ...open, expectedOn: window }] }, _sum: { value: true } }) : [],
      undated: window ? await tx.crmDeal.count({ where: { AND: [visibleDeals(scope), { ...open, expectedOn: null }] } }) : 0,
      calls: await tx.$queryRaw<{ userId: string; shopId: string; calls: number; today: number }[]>`
        SELECT a.created_by_id AS "userId", l.shop_id AS "shopId", count(*) FILTER (WHERE a.created_at >= ${during.gte} AND a.created_at < ${during.lt})::int AS calls, count(*) FILTER (WHERE a.created_at >= ${day.from} AND a.created_at < ${day.to})::int AS today
        FROM crm_activities a JOIN crm_leads l ON l.id = a.lead_id AND l.deleted_at IS NULL AND l.shop_id IS NOT NULL
        WHERE a.company_id = ${scope.companyId}::uuid AND a.type = 'CALL' AND a.created_by_id IS NOT NULL
          AND ((a.created_at >= ${during.gte} AND a.created_at < ${during.lt}) OR (a.created_at >= ${day.from} AND a.created_at < ${day.to}))
        GROUP BY 1, 2`,
    }), TOO_SLOW);

    const lines = new Map<string, Line>();
    const add = (userId: string | null, shopId: string | null, reached: Partial<Reached>, target?: Target) => {
      // A call is counted for whoever made it, also on a lead a colleague has now, so its line is checked by itself.
      if (!userId || !shopId || !seesLine(scope, shopId, userId)) return;
      const line = lines.get(userId) ?? { userId, reached: NOTHING, target: NO_TARGET };
      lines.set(userId, { userId, reached: addReached(line.reached, reached), target: target ? addTarget(line.target, target) : line.target });
    };
    for (const row of found.targets) add(row.userId, row.shopId, {}, targetOf(row));
    for (const row of found.leads) add(row.ownerId, row.shopId, { newLeads: row._count._all });
    for (const row of found.won) add(row.ownerId, row.shopId, { dealsWon: row._count._all, wonValue: row._sum.value?.toNumber() ?? 0 });
    for (const row of found.open) add(row.ownerId, row.shopId, { open: (row._sum.value ?? new Prisma.Decimal(0)).times(chanceIn(setup, row.pipelineKey, row.stageKey)).dividedBy(100).toDecimalPlaces(2).toNumber() });
    // Today belongs to the month that is running.
    const running = first === firstOf(today);
    for (const row of found.calls) if (running || row.calls > 0) add(row.userId, row.shopId, { calls: row.calls, callsToday: running ? row.today : 0 });
    return { lines, undated: found.undated };
  }

  /**
   * The folders of the sales person tree with the sum of their people. A team leader gets the teams they lead; who sees
   * everybody of a shop gets every team, over the people they see. A salesperson gets none: it would only be their own line.
   */
  private async teams(scope: CrmScope, lines: Line[]) {
    const nodes = await this.prisma.salesPerson.findMany({ where: { companyId: scope.companyId, isActive: true }, select: { id: true, name: true, parentId: true, isGroup: true, isActive: true, userId: true }, orderBy: { name: 'asc' } });
    const wide = scope.company || scope.seenShopIds.length > 0;
    const mine = new Set([scope.userId, ...scope.teamUserIds]);
    return nodes.filter((one) => one.isGroup).flatMap((team) => {
      // Everybody below this folder, found as if it alone had a leader, and whoever leads it: their own sales count too.
      const people = new Set([...ledPeople(nodes.map((one) => (one.id === team.id ? { ...one, userId: LEADER } : one)), LEADER), ...(team.userId ? [team.userId] : [])]);
      if (people.size === 0 || (!wide && (scope.teamUserIds.length === 0 || [...people].some((id) => !mine.has(id))))) return [];
      const seen = lines.filter((line) => people.has(line.userId));
      return seen.length > 0 ? [{ id: team.id, name: team.name, people: seen.length, ...together(seen) }] : [];
    });
  }
}

const LEADER = 'the leader of this folder';
