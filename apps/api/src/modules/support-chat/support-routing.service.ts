import { Injectable, Logger } from '@nestjs/common';
import { SupportPriority, type SupportRoutingRule, type SupportTeam } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';

export type RouteInput = { category: string | null; reason: string; priority?: SupportPriority };
export type RouteOutcome = { team: { id: string; key: string; name: string } | null; priority: SupportPriority; ruleId: string | null };

type CachedTeam = Pick<SupportTeam, 'id' | 'key' | 'name' | 'isDefault' | 'isActive'>;
type CachedRule = Pick<SupportRoutingRule, 'id' | 'sortOrder' | 'matchCategory' | 'matchKeywords' | 'priorityFloor' | 'teamId'>;

const PRIORITY_RANK: Record<SupportPriority, number> = { URGENT: 0, HIGH: 1, NORMAL: 2, LOW: 3 };
const CACHE_MS = 60_000;

/**
 * Picks the team for an escalation: the first active rule (lowest sortOrder) whose category and keywords match, whose
 * team is active; the priority is raised to the rule's floor when it has one. Nothing matches: the default team.
 * Pure, so the rules are unit-tested without the database.
 */
export function pickTeam(
  rules: CachedRule[],
  teams: Pick<CachedTeam, 'id' | 'key' | 'name' | 'isActive' | 'isDefault'>[],
  input: RouteInput,
): RouteOutcome {
  const category = input.category?.trim().toLowerCase() || null;
  const words = ` ${input.reason.toLowerCase()} `;
  const active = new Map(teams.filter((t) => t.isActive).map((t) => [t.id, t]));
  for (const rule of [...rules].sort((a, b) => a.sortOrder - b.sortOrder || a.id.localeCompare(b.id))) {
    if (rule.matchCategory !== null && rule.matchCategory.toLowerCase() !== category) continue;
    // Keywords are substrings of the reason, so "Payment failed at checkout" matches "payment failed".
    if (rule.matchKeywords.length > 0 && !rule.matchKeywords.some((keyword) => words.includes(keyword.toLowerCase()))) continue;
    const team = active.get(rule.teamId);
    if (!team) continue;
    const priority = higherOf(input.priority ?? SupportPriority.NORMAL, rule.priorityFloor);
    return { team: { id: team.id, key: team.key, name: team.name }, priority, ruleId: rule.id };
  }
  const fallback = teams.find((team) => team.isActive && team.isDefault) ?? teams.find((team) => team.isActive) ?? null;
  return { team: fallback ? { id: fallback.id, key: fallback.key, name: fallback.name } : null, priority: input.priority ?? SupportPriority.NORMAL, ruleId: null };
}

const higherOf = (a: SupportPriority, b?: SupportPriority | null): SupportPriority =>
  b && PRIORITY_RANK[b] < PRIORITY_RANK[a] ? b : a;

/**
 * Routing and the team directory, cached in this process for a minute: escalations are rare enough that config written
 * a minute late is fine, and the cache is read many times a minute by the bot and the customer panel. Both reads run
 * with system access: the tables fail closed for tenants (RLS), and no customer route needs a rule, only a team name.
 */
@Injectable()
export class SupportRoutingService {
  private readonly logger = new Logger(SupportRoutingService.name);
  private cache: { teams: (CachedTeam & { isActive: boolean })[]; rules: CachedRule[]; at: number } | null = null;
  private inFlight: Promise<NonNullable<typeof this.cache>> | null = null;

  constructor(private readonly prisma: PrismaService) {}

  /** The team for an escalation, and its (possibly raised) priority. Falls back safely when nothing is configured. */
  async route(input: RouteInput): Promise<RouteOutcome> {
    const { teams, rules } = await this.latest();
    return pickTeam(rules, teams, input);
  }

  /** A team's display name by id, for the customer panel and the inbox; null when unknown. */
  async teamName(teamId: string | null): Promise<string | null> {
    if (!teamId) return null;
    const { teams } = await this.latest();
    return teams.find((team) => team.id === teamId && team.isActive)?.name ?? null;
  }

  /** The active teams, for the inbox filter. */
  async teams(): Promise<Array<{ id: string; key: string; name: string }>> {
    const { teams } = await this.latest();
    return teams.filter((team) => team.isActive).map(({ id, key, name }) => ({ id, key, name }));
  }

  private async latest() {
    if (this.cache && Date.now() - this.cache.at < CACHE_MS) return this.cache;
    this.inFlight ??= TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction((tx) =>
        Promise.all([
          tx.supportTeam.findMany({ where: { isActive: true }, orderBy: { sortOrder: 'asc' }, select: { id: true, key: true, name: true, isDefault: true, isActive: true } }),
          tx.supportRoutingRule.findMany({ where: { isActive: true }, select: { id: true, sortOrder: true, matchCategory: true, matchKeywords: true, priorityFloor: true, teamId: true } }),
        ]),
      ),
    )
      .then(([teams, rules]) => (this.cache = { teams, rules, at: Date.now() }))
      .catch((err: unknown) => {
        this.logger.error(`Support routing config not loaded: ${err instanceof Error ? err.message : String(err)}`);
        // Fail over to a person rather than block a handover: no rules, no teams.
        this.cache ??= { teams: [], rules: [], at: Date.now() };
        return this.cache;
      })
      .finally(() => (this.inFlight = null));
    this.cache ??= await this.inFlight;
    return this.cache;
  }
}
