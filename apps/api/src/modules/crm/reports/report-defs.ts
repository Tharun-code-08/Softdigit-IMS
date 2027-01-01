import { CrmStageKind, CrmStatusKind, Prisma } from '@prisma/client';
import { startOfDayIn } from '../../../common/utils/business-date';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { CrmSetup } from '../setup/crm-setup.schema';
import { TICKET_KINDS, type TicketKind } from '../care/tickets';
import { expectedWithin } from '../targets/target-math';
import type { ReportKey } from './report-keys';

/** The records behind one figure. The figure is counted from this filter, and the same filter lists them. */
export type Cell = { of: 'leads'; where: Prisma.CrmLeadWhereInput } | { of: 'deals'; where: Prisma.CrmDealWhereInput; sum?: 'value' | 'weighted' }
  /** `hours`: the average time from writing down to solving, instead of how many. */
  | { of: 'tickets'; where: Prisma.CrmComplaintWhereInput; hours?: boolean };
/** `plain`: figures that are not counted from records, such as a target. Nothing opens behind them. */
export type ReportRow = { key: string; label: string; money?: boolean; cells: Record<string, Cell>; plain?: Record<string, number | null> };
/** `ratio` is a share of two other columns, in percent. It opens the records of the first of the two. `sum` adds two others up. */
export type Column = { key: string; label: string; money?: boolean; plain?: true; sum?: [string, string]; ratio?: [string, string]; /** Left out while deals are switched off. */ deals?: boolean; /** An average: it opens nothing. */ hours?: boolean };
export type ReportContext = {
  prisma: PrismaService;
  setup: CrmSetup;
  /** What this person may see: every figure starts from these. */
  leads: Prisma.CrmLeadWhereInput;
  deals: Prisma.CrmDealWhereInput;
  tickets: Prisma.CrmComplaintWhereInput;
  targets: Prisma.CrmTargetWhereInput;
  timeZone: string;
  /** Days in the company's calendar, as `yyyy-mm-dd`. */
  fromDay: string;
  toDay: string;
  today: string;
};
export type ReportDef = {
  title: string;
  /** How the figures are worked out, and which date counts. Shown with the report. */
  formula: string;
  /** False: how things stand today, whatever days are chosen. */
  periodic: boolean;
  /** Needs deals switched on. */
  deals: boolean;
  /** Needs the service desk, and the right to see customers. */
  service?: boolean;
  columns: Column[];
  rows: (ctx: ReportContext) => Promise<ReportRow[]>;
};

const DAY = 86_400_000;
const day = (date: Date) => date.toISOString().slice(0, 10);
const plus = (from: string, days: number) => day(new Date(Date.parse(`${from}T00:00:00.000Z`) + days * DAY));
/** The first day of the month `months` after the month of `from`. */
const month = (from: string, months: number) => day(new Date(Date.UTC(Number(from.slice(0, 4)), Number(from.slice(5, 7)) - 1 + months, 1)));
/** The same day one month before, or the last day of that month when it is shorter. */
const monthBefore = (of: string) => {
  const first = month(of, -1);
  const last = Number(plus(month(of, 0), -1).slice(8));
  return `${first.slice(0, 8)}${String(Math.min(Number(of.slice(8)), last)).padStart(2, '0')}`;
};
const monthName = (first: string) => new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${first}T00:00:00.000Z`));
const date = (of: string) => new Date(`${of}T00:00:00.000Z`);
/** Instants of whole days, both ends included. */
const between = (ctx: ReportContext, from = ctx.fromDay, to = ctx.toDay) => ({ gte: startOfDayIn(from, ctx.timeZone), lt: startOfDayIn(plus(to, 1), ctx.timeZone) });

const leads = (ctx: ReportContext, ...and: Prisma.CrmLeadWhereInput[]): Cell => ({ of: 'leads', where: { AND: [ctx.leads, ...and] } });
const deals = (ctx: ReportContext, where: Prisma.CrmDealWhereInput, sum?: 'value' | 'weighted'): Cell => ({ of: 'deals', where: { AND: [ctx.deals, where] }, sum });

const tickets = (ctx: ReportContext, where: Prisma.CrmComplaintWhereInput, hours?: boolean): Cell => ({ of: 'tickets', where: { AND: [ctx.tickets, where] }, hours });

const OPEN_LEADS: Prisma.CrmLeadWhereInput = { statusKind: { notIn: [CrmStatusKind.CONVERTED, CrmStatusKind.CLOSED] } };
const COUNT_AND_VALUE: Column[] = [{ key: 'count', label: 'Deals' }, { key: 'value', label: 'Worth', money: true }];
const WITH_WEIGHTED: Column[] = [...COUNT_AND_VALUE, { key: 'weighted', label: 'Worth × chance', money: true }];
const moneyCells = (ctx: ReportContext, where: Prisma.CrmDealWhereInput) => ({ count: deals(ctx, where), value: deals(ctx, where, 'value'), weighted: deals(ctx, where, 'weighted') });

/** Owners by id, as their names. */
async function namesOf(prisma: PrismaService, owners: (string | null)[]): Promise<(owner: string | null) => string> {
  const people = new Map((await prisma.user.findMany({ where: { id: { in: owners.flatMap((one) => one ?? []) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
  return (owner) => (owner ? (people.get(owner) ?? 'Unknown') : 'Unassigned');
}

/** The stages of every pipeline, named after the pipeline when there are several. */
const stages = (setup: CrmSetup) => setup.pipelines.flatMap((pipeline) => pipeline.stages.map((stage) => ({ pipeline, stage, label: (name: string) => (setup.pipelines.length > 1 ? `${pipeline.name} · ${name}` : name) })));

export const REPORTS: Record<ReportKey, ReportDef> = {
  month: {
    title: 'Against the month before',
    formula: 'Leads added, leads made customers and deals won on the chosen days, against the same days one month earlier.',
    periodic: true,
    deals: false,
    columns: [{ key: 'now', label: 'These days' }, { key: 'before', label: 'A month earlier' }],
    rows: async (ctx) => {
      const days = { now: between(ctx), before: between(ctx, monthBefore(ctx.fromDay), monthBefore(ctx.toDay)) };
      const both = (cell: (range: ReturnType<typeof between>) => Cell) => ({ now: cell(days.now), before: cell(days.before) });
      const won = (closedAt: ReturnType<typeof between>) => ({ stageKind: CrmStageKind.WON, closedAt });
      return [
        { key: 'added', label: 'New leads', cells: both((createdAt) => leads(ctx, { createdAt })) },
        { key: 'converted', label: 'Became customers', cells: both((convertedAt) => leads(ctx, { convertedAt })) },
        ...(ctx.setup.features.deals
          ? [
              { key: 'won', label: 'Deals won', cells: both((closedAt) => deals(ctx, won(closedAt))) },
              { key: 'worth', label: 'Worth won', money: true, cells: both((closedAt) => deals(ctx, won(closedAt), 'value')) },
            ]
          : []),
      ];
    },
  },
  funnel: {
    title: 'Sales funnel',
    formula: 'Deals that came into each stage on the chosen days, each deal counted once in a stage. A deal can skip a stage.',
    periodic: true,
    deals: true,
    columns: [{ key: 'reached', label: 'Deals' }],
    rows: async (ctx) => {
      const createdAt = between(ctx);
      const type = { in: ['CREATED', 'STAGE'] };
      // What a stage was called then, so that renaming one does not rewrite the past.
      const seen = await ctx.prisma.crmDealEvent.findMany({ where: { type, createdAt, deal: ctx.deals }, distinct: ['pipelineKey', 'stageKey'], orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { pipelineKey: true, stageKey: true, stageName: true } });
      return stages(ctx.setup).flatMap(({ pipeline, stage, label }) => {
        const then = seen.find((one) => one.pipelineKey === pipeline.key && one.stageKey === stage.key);
        if (!then && !stage.active) return [];
        return [{ key: `${pipeline.key}:${stage.key}`, label: label(then?.stageName ?? stage.name), cells: { reached: deals(ctx, { events: { some: { type, pipelineKey: pipeline.key, stageKey: stage.key, createdAt } } }) } }];
      });
    },
  },
  money: {
    title: 'Money by stage',
    formula: 'Open deals as they stand today. Worth × chance is each worth times the chance of its stage.',
    periodic: false,
    deals: true,
    columns: WITH_WEIGHTED,
    rows: async (ctx) => {
      const held = await ctx.prisma.crmDeal.groupBy({ by: ['pipelineKey', 'stageKey'], where: { AND: [ctx.deals, { stageKind: CrmStageKind.OPEN }] }, _count: { _all: true }, orderBy: [{ pipelineKey: 'asc' }, { stageKey: 'asc' }] });
      return stages(ctx.setup).flatMap(({ pipeline, stage, label }) => {
        const shown = stage.kind === CrmStageKind.OPEN && (stage.active || held.some((one) => one.pipelineKey === pipeline.key && one.stageKey === stage.key));
        return shown ? [{ key: `${pipeline.key}:${stage.key}`, label: label(stage.name), cells: moneyCells(ctx, { pipelineKey: pipeline.key, stageKey: stage.key, stageKind: CrmStageKind.OPEN }) }] : [];
      });
    },
  },
  won_lost: {
    title: 'Won and lost',
    formula: 'Deals closed on the chosen days, by the day they were won or lost.',
    periodic: true,
    deals: true,
    columns: COUNT_AND_VALUE,
    rows: async (ctx) =>
      ([['won', 'Won', CrmStageKind.WON], ['lost', 'Lost', CrmStageKind.LOST]] as const).map(([key, label, stageKind]) => {
        const where = { stageKind, closedAt: between(ctx) };
        return { key, label, cells: { count: deals(ctx, where), value: deals(ctx, where, 'value') } };
      }),
  },
  lost_reasons: {
    title: 'Why sales were lost',
    formula: 'Deals lost on the chosen days, by the reason given.',
    periodic: true,
    deals: true,
    columns: COUNT_AND_VALUE,
    rows: async (ctx) => {
      const lost = { stageKind: CrmStageKind.LOST, closedAt: between(ctx) };
      const given = await ctx.prisma.crmDeal.groupBy({ by: ['lostReason'], where: { AND: [ctx.deals, lost] }, _count: { _all: true }, orderBy: { lostReason: 'asc' } });
      return given.map(({ lostReason }) => {
        const where = { ...lost, lostReason };
        const label = lostReason === null ? 'No reason given' : (ctx.setup.lostReasons.find((one) => one.key === lostReason)?.name ?? lostReason);
        return { key: lostReason ?? 'none', label, cells: { count: deals(ctx, where), value: deals(ctx, where, 'value') } };
      });
    },
  },
  expected: {
    title: 'Money expected',
    formula: 'Open deals as they stand today, by the date each is expected. Worth × chance is each worth times the chance of its stage.',
    periodic: false,
    deals: true,
    columns: WITH_WEIGHTED,
    rows: async (ctx) => {
      const open = (expectedOn: Prisma.CrmDealWhereInput['expectedOn']) => moneyCells(ctx, { stageKind: CrmStageKind.OPEN, expectedOn });
      const months = Array.from({ length: 6 }, (_, i) => {
        const first = month(ctx.today, i);
        return { key: first.slice(0, 7), label: monthName(first), cells: open({ gte: date(i === 0 ? ctx.today : first), lt: date(month(ctx.today, i + 1)) }) };
      });
      return [
        { key: 'late', label: 'Date passed', cells: open({ lt: date(ctx.today) }) },
        ...months,
        { key: 'later', label: 'Later', cells: open({ gte: date(month(ctx.today, 6)) }) },
        { key: 'none', label: 'No date', cells: open(null) },
      ];
    },
  },
  sources: {
    title: 'Where leads come from',
    formula: 'Leads added on the chosen days, by source. Customers: those of them that are customers today.',
    periodic: true,
    deals: false,
    columns: [{ key: 'added', label: 'Leads' }, { key: 'converted', label: 'Customers' }, { key: 'rate', label: 'Share', ratio: ['converted', 'added'] }],
    rows: async (ctx) => {
      const added = { createdAt: between(ctx) };
      const found = await ctx.prisma.crmLead.groupBy({ by: ['sourceKey'], where: { AND: [ctx.leads, added] }, _count: { _all: true }, orderBy: { sourceKey: 'asc' } });
      return found.map(({ sourceKey }) => ({
        key: sourceKey,
        label: ctx.setup.sources.find((one) => one.key === sourceKey)?.name ?? sourceKey,
        cells: { added: leads(ctx, added, { sourceKey }), converted: leads(ctx, added, { sourceKey }, { statusKind: CrmStatusKind.CONVERTED }) },
      }));
    },
  },
  conversion: {
    title: 'Leads that became customers',
    formula: 'Leads added in each of the six months up to the last chosen day, and how many of them are customers today. Young leads may still become customers.',
    periodic: true,
    deals: false,
    columns: [{ key: 'added', label: 'Leads' }, { key: 'converted', label: 'Customers' }, { key: 'rate', label: 'Share', ratio: ['converted', 'added'] }],
    rows: async (ctx) =>
      Array.from({ length: 6 }, (_, i) => {
        const first = month(ctx.toDay, i - 5);
        const last = plus(month(ctx.toDay, i - 4), -1);
        const added = { createdAt: between(ctx, first, last < ctx.toDay ? last : ctx.toDay) };
        return { key: first.slice(0, 7), label: monthName(first), cells: { added: leads(ctx, added), converted: leads(ctx, added, { statusKind: CrmStatusKind.CONVERTED }) } };
      }),
  },
  salesperson: {
    title: 'By salesperson',
    formula: 'Leads added and deals won on the chosen days, counted for whoever owns them now. Late: open leads whose follow-up date has passed today.',
    periodic: true,
    deals: false,
    columns: [
      { key: 'added', label: 'Leads' }, { key: 'contacted', label: 'Talked to' }, { key: 'converted', label: 'Customers' },
      { key: 'won', label: 'Deals won', deals: true }, { key: 'wonValue', label: 'Worth won', money: true, deals: true }, { key: 'late', label: 'Late follow-ups' },
    ],
    rows: async (ctx) => {
      const added = { createdAt: between(ctx) };
      const late = { ...OPEN_LEADS, nextFollowUpAt: { lt: startOfDayIn(ctx.today, ctx.timeZone) } };
      const won = { stageKind: CrmStageKind.WON, closedAt: between(ctx) };
      const [fromAdded, fromLate, fromWon] = await Promise.all([
        ctx.prisma.crmLead.groupBy({ by: ['ownerId'], where: { AND: [ctx.leads, added] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } }),
        ctx.prisma.crmLead.groupBy({ by: ['ownerId'], where: { AND: [ctx.leads, late] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } }),
        ctx.setup.features.deals ? ctx.prisma.crmDeal.groupBy({ by: ['ownerId'], where: { AND: [ctx.deals, won] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } }) : [],
      ]);
      const owners = [...new Set([...fromAdded, ...fromLate, ...fromWon].map((one) => one.ownerId))];
      const name = await namesOf(ctx.prisma, owners);
      return owners
        .map((ownerId) => ({
          key: ownerId ?? 'none',
          label: name(ownerId),
          cells: {
            added: leads(ctx, added, { ownerId }),
            contacted: leads(ctx, added, { ownerId }, { firstContactAt: { not: null } }),
            converted: leads(ctx, added, { ownerId }, { statusKind: CrmStatusKind.CONVERTED }),
            ...(ctx.setup.features.deals ? { won: deals(ctx, { ...won, ownerId }), wonValue: deals(ctx, { ...won, ownerId }, 'value') } : {}),
            late: leads(ctx, late, { ownerId }),
          } as Record<string, Cell>,
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
    },
  },
  first_answer: {
    title: 'First answer',
    formula: 'Leads added on the chosen days: those somebody has talked to, and those still waiting. The average is from the enquiry to the first talk.',
    periodic: true,
    deals: false,
    columns: [{ key: 'leads', label: 'Leads' }],
    rows: async (ctx) => {
      const added = { createdAt: between(ctx) };
      return [
        { key: 'answered', label: 'Talked to', cells: { leads: leads(ctx, added, { firstContactAt: { not: null } }) } },
        { key: 'waiting', label: 'Still waiting', cells: { leads: leads(ctx, added, { firstContactAt: null }) } },
      ];
    },
  },
  lead_age: {
    title: 'How old the open leads are',
    formula: 'Leads that are open today, by the days since they were added.',
    periodic: false,
    deals: false,
    columns: [{ key: 'leads', label: 'Leads' }],
    rows: async (ctx) => {
      const before = (days: number) => startOfDayIn(plus(ctx.today, -days), ctx.timeZone);
      const age = (key: string, label: string, createdAt: Prisma.DateTimeFilter) => ({ key, label, cells: { leads: leads(ctx, OPEN_LEADS, { createdAt }) } });
      return [
        age('week', '7 days or less', { gte: before(7) }),
        age('month', '8 to 30 days', { gte: before(30), lt: before(7) }),
        age('quarter', '31 to 90 days', { gte: before(90), lt: before(30) }),
        age('older', 'More than 90 days', { lt: before(90) }),
      ];
    },
  },
  followups: {
    title: 'Follow-ups',
    formula: 'Open leads with a follow-up due today or already late, as they stand today, for whoever owns them now.',
    periodic: false,
    deals: false,
    columns: [{ key: 'today', label: 'Today' }, { key: 'late', label: 'Overdue' }],
    rows: async (ctx) => {
      const starts = startOfDayIn(ctx.today, ctx.timeZone);
      const ends = startOfDayIn(plus(ctx.today, 1), ctx.timeZone);
      const due = (nextFollowUpAt: Prisma.DateTimeFilter) => ({ ...OPEN_LEADS, nextFollowUpAt });
      const owners = (await ctx.prisma.crmLead.groupBy({ by: ['ownerId'], where: { AND: [ctx.leads, due({ lt: ends })] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } })).map((one) => one.ownerId);
      const name = await namesOf(ctx.prisma, owners);
      return owners
        .map((ownerId) => ({ key: ownerId ?? 'none', label: name(ownerId), cells: { today: leads(ctx, due({ gte: starts, lt: ends }), { ownerId }), late: leads(ctx, due({ lt: starts }), { ownerId }) } as Record<string, Cell> }))
        .sort((a, b) => a.label.localeCompare(b.label));
    },
  },
  tickets: {
    title: 'Service tickets now',
    formula: 'Tickets that are not solved, as they stand today, for whoever has them. Late: the time to solve them is over.',
    periodic: false,
    deals: false,
    service: true,
    columns: [{ key: 'open', label: 'Open' }, { key: 'late', label: 'Late' }],
    rows: async (ctx) => {
      const open = { state: { not: 'SOLVED' } };
      const late = { ...open, dueAt: { lt: new Date() } };
      const owners = (await ctx.prisma.crmComplaint.groupBy({ by: ['ownerId'], where: { AND: [ctx.tickets, open] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } })).map((one) => one.ownerId);
      const name = await namesOf(ctx.prisma, owners);
      return owners
        .map((ownerId) => ({ key: ownerId ?? 'none', label: name(ownerId), cells: { open: tickets(ctx, { ...open, ownerId }), late: tickets(ctx, { ...late, ownerId }) } as Record<string, Cell> }))
        .sort((a, b) => a.label.localeCompare(b.label));
    },
  },
  ticket_kinds: {
    title: 'Service by kind',
    formula: 'Tickets written down and tickets solved on the chosen days. Late: those whose time ended on these days before they were solved. Hours: from writing down to solving, on average, nights and days off included.',
    periodic: true,
    deals: false,
    service: true,
    columns: [{ key: 'added', label: 'New' }, { key: 'solved', label: 'Solved' }, { key: 'late', label: 'Late' }, { key: 'hours', label: 'Hours to solve', hours: true }],
    rows: async (ctx) => {
      const days = between(ctx);
      const [added, solved] = [{ createdAt: days }, { state: 'SOLVED', solvedAt: days }];
      const late = { dueAt: days, OR: [{ raisedAt: { not: null } }, { state: { not: 'SOLVED' }, dueAt: { lt: new Date() } }] };
      const seen = await ctx.prisma.crmComplaint.groupBy({ by: ['kind'], where: { AND: [ctx.tickets, { OR: [added, solved, late] }] }, _count: { _all: true }, orderBy: { kind: 'asc' } });
      return (Object.keys(TICKET_KINDS) as TicketKind[])
        .filter((kind) => seen.some((one) => one.kind === kind))
        .map((kind) => ({ key: kind, label: TICKET_KINDS[kind], cells: { added: tickets(ctx, { ...added, kind }), solved: tickets(ctx, { ...solved, kind }), late: tickets(ctx, { ...late, kind }), hours: tickets(ctx, { ...solved, kind }, true) } as Record<string, Cell> }));
    },
  },
  forecast: {
    title: 'Forecast against target',
    formula: 'Won: deals won on the chosen days, for whoever owns them now. Open × chance: open deals expected by the end of the last chosen month, late ones too, each times the chance of its stage; deals without an expected date are left out, and a month that is over expects nothing. Target: the sum of the targets set for the chosen months.',
    periodic: true,
    deals: true,
    columns: [
      { key: 'won', label: 'Won', money: true }, { key: 'weighted', label: 'Open × chance', money: true }, { key: 'forecast', label: 'Together', money: true, sum: ['won', 'weighted'] },
      { key: 'target', label: 'Target', money: true, plain: true }, { key: 'reached', label: 'Won of the target', ratio: ['won', 'target'] },
    ],
    rows: async (ctx) => {
      const won = { stageKind: CrmStageKind.WON, closedAt: between(ctx) };
      const within = expectedWithin(ctx.fromDay, ctx.toDay, ctx.today);
      // A month that is over: no deal counts, which the filter has to say as well.
      const open: Prisma.CrmDealWhereInput = within ? { stageKind: CrmStageKind.OPEN, expectedOn: within } : { id: { in: [] } };
      const [fromWon, fromOpen, targets] = await Promise.all([
        ctx.prisma.crmDeal.groupBy({ by: ['ownerId'], where: { AND: [ctx.deals, won] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } }),
        ctx.prisma.crmDeal.groupBy({ by: ['ownerId'], where: { AND: [ctx.deals, open] }, _count: { _all: true }, orderBy: { ownerId: 'asc' } }),
        ctx.prisma.crmTarget.groupBy({ by: ['userId'], where: { AND: [ctx.targets, { wonValue: { not: null }, month: { gte: date(month(ctx.fromDay, 0)), lt: date(month(ctx.toDay, 1)) } }] }, _sum: { wonValue: true }, orderBy: { userId: 'asc' } }),
      ]);
      const owners = [...new Set([...[...fromWon, ...fromOpen].map((one) => one.ownerId), ...targets.map((one) => one.userId)])];
      const name = await namesOf(ctx.prisma, owners);
      return owners
        .map((ownerId) => ({
          key: ownerId ?? 'none', label: name(ownerId),
          cells: { won: deals(ctx, { ...won, ownerId }, 'value'), weighted: deals(ctx, { ...open, ownerId }, 'weighted') } as Record<string, Cell>,
          plain: { target: targets.find((one) => one.userId === ownerId)?._sum.wonValue?.toNumber() ?? null },
        }))
        .sort((a, b) => a.label.localeCompare(b.label));
    },
  },
  revenue_source: {
    title: 'Revenue by source',
    formula: 'Deals won on the chosen days and what they were worth, by the source of the lead they came from. A deal whose lead is gone, or that you may not see, stands under "No lead".',
    periodic: true,
    deals: true,
    columns: [{ key: 'count', label: 'Deals won' }, { key: 'value', label: 'Worth won', money: true }],
    rows: async (ctx) => {
      const won = { stageKind: CrmStageKind.WON, closedAt: between(ctx) };
      const found = await ctx.prisma.crmLead.groupBy({ by: ['sourceKey'], where: { AND: [ctx.leads, { deals: { some: { AND: [ctx.deals, won] } } }] }, _count: { _all: true }, orderBy: { sourceKey: 'asc' } });
      const order = (key: string) => ctx.setup.sources.findIndex((one) => one.key === key);
      // The source is a fact of the lead, so it is told only of a lead the reader may see.
      const row = (key: string, label: string, where: Prisma.CrmDealWhereInput): ReportRow => ({ key, label, cells: { count: deals(ctx, where), value: deals(ctx, where, 'value') } });
      const alone = { ...won, NOT: { lead: ctx.leads } };
      return [
        ...found.sort((a, b) => order(a.sourceKey) - order(b.sourceKey)).map(({ sourceKey }) => row(sourceKey, ctx.setup.sources.find((one) => one.key === sourceKey)?.name ?? sourceKey, { ...won, lead: { AND: [ctx.leads, { sourceKey }] } })),
        ...((await ctx.prisma.crmDeal.count({ where: { AND: [ctx.deals, alone] } })) > 0 ? [row('no-lead', 'No lead', alone)] : []),
      ];
    },
  },
};
