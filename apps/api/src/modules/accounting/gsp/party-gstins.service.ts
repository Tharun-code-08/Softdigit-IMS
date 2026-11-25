import { randomUUID } from 'crypto';
import { ConflictException, HttpException, Inject, Injectable, Logger } from '@nestjs/common';
import { AccountingBooksStatus, Prisma } from '@prisma/client';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../../common/cache/redis.provider';
import { isValidGstin, looksLikeGstin } from '../../../common/utils/gstin';
import { PrismaService } from '../../../prisma/prisma.service';
import { GspError } from './gst-portal.provider';
import { GSTIN_LOOKUP_FRESH_MS, GstPortalService } from './gst-portal.service';

export const PARTY_GSTIN_QUEUE = 'party-gstin-check';
/** Most GSTINs the nightly check asks the portal about per company; the rest wait for the next night. */
export const PARTY_GSTIN_CHECK_LIMIT = 200;
/** Most an on-demand check asks about by default: it runs inside the request, one portal call after another. */
export const PARTY_GSTIN_ON_DEMAND_LIMIT = 50;
/** How many recent failures the usage page lists. */
const RECENT_FAILURES = 20;
/** Failures a check lists in its result. */
const MAX_FAILURES_LISTED = 20;
/** Unexpected errors in a row (not the portal's refusal of one GSTIN) that stop a check. */
const MAX_ERRORS_IN_A_ROW = 5;
/** A check holds the company's lock at most this long (a crashed one frees it then). */
const LOCK_TTL_MS = 30 * 60 * 1000;
/** Portal errors about the sign-in or set-up, not one GSTIN: every further call would fail the same way. */
const SYSTEMIC_CODES = new Set(['NO_PROVIDER', 'NO_CREDENTIALS', 'VAULT']);
const NO_CREDENTIALS = 'GSTINs are checked on the GST portal through your credentials: save and verify them on GST setup first';
const DEFAULT_TIME_ZONE = 'Asia/Kolkata';

export type PartyGstinState = 'ACTIVE' | 'CANCELLED' | 'SUSPENDED' | 'INACTIVE' | 'REFUSED' | 'UNCHECKED' | 'INVALID';
export type PartyGstinFilter = 'problems' | 'unchecked' | 'all';
const STATES: PartyGstinState[] = ['ACTIVE', 'CANCELLED', 'SUSPENDED', 'INACTIVE', 'REFUSED', 'UNCHECKED', 'INVALID'];
const PROBLEMS: PartyGstinState[] = ['CANCELLED', 'SUSPENDED', 'INACTIVE', 'REFUSED', 'INVALID'];

export type PartyGstinRow = {
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  partyName: string;
  partyCode: string;
  gstin: string;
  state: PartyGstinState;
  /** Last check (or refusal) a week old or more: the next check asks again. */
  stale: boolean;
  legalName: string | null;
  tradeName: string | null;
  cancelledOn: string | null;
  /** When the portal last answered (or refused) about it. */
  checkedAt: string | null;
  /** The portal's refusal, for REFUSED. */
  error: string | null;
};

type Lookup = { status: string; checkedAt: Date };
type Failure = { failedAt: Date };

/** A party's tax id as a GSTIN to check: upper case without spaces, or null when it is not one (empty, or a foreign tax id). */
export function normaliseGstin(raw: string | null | undefined): string | null {
  const value = (raw ?? '').replace(/\s+/g, '').toUpperCase();
  return value && looksLikeGstin(value) ? value : null;
}

/**
 * The report's state for a party GSTIN from its last portal answer: the newer of the last successful lookup and the
 * last refusal. Statuses other than the known three count as INACTIVE.
 */
export function gstinState(gstin: string, lookup: Lookup | null | undefined, failure?: Failure | null): PartyGstinState {
  if (!isValidGstin(gstin)) return 'INVALID';
  if (failure && (!lookup || failure.failedAt.getTime() >= lookup.checkedAt.getTime())) return 'REFUSED';
  if (!lookup) return 'UNCHECKED';
  const status = lookup.status.toUpperCase();
  return status === 'ACTIVE' || status === 'CANCELLED' || status === 'SUSPENDED' ? status : 'INACTIVE';
}

function errorText(error: HttpException): string {
  const body = error.getResponse();
  const message = typeof body === 'string' ? body : (body as { message?: unknown })?.message;
  return Array.isArray(message) ? message.join('; ') : String(message ?? error.message);
}

/** A time zone name safe to hand to Postgres (letters, digits, / _ + -), else the default. */
function safeTimeZone(tz: string | null | undefined): string {
  return tz && /^[A-Za-z][A-Za-z0-9_+\-/]{0,63}$/.test(tz) ? tz : DEFAULT_TIME_ZONE;
}

/**
 * B5.3: the GSTIN status of every active customer and supplier whose tax id is a GSTIN, from the GST portal through the
 * week's lookup cache (GstPortalService.lookupGstin): a report of the cancelled, suspended, inactive, refused or
 * mistyped ones, a check of those due (on demand or nightly), and how the company uses the portal (gsp_requests).
 */
@Injectable()
export class PartyGstinsService {
  private readonly logger = new Logger(PartyGstinsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly portal: GstPortalService,
    @Inject(REDIS_CLIENT) private readonly redis: Redis,
  ) {}

  /** Every party GSTIN with its state, the filter's rows, and counts by state. */
  async report(companyId: string, filter: PartyGstinFilter = 'all', now = new Date()) {
    const rows = await this.rows(companyId, now);
    const counts = Object.fromEntries(STATES.map((s) => [s, rows.filter((r) => r.state === s).length])) as Record<PartyGstinState, number>;
    const distinct = new Set(rows.filter((r) => r.state !== 'INVALID').map((r) => r.gstin));
    const shown = filter === 'problems' ? rows.filter((r) => PROBLEMS.includes(r.state)) : filter === 'unchecked' ? rows.filter(isDue) : rows;
    return {
      summary: { parties: rows.length, gstins: distinct.size, due: dueGstins(rows).length, stale: rows.filter((r) => r.stale).length, ...counts },
      canCheck: Boolean(await this.checkingRegistration(companyId)),
      rows: shown,
    };
  }

  /**
   * Asks the portal about the party GSTINs due (never checked first, then the longest since their last check), at most
   * `limit`, one after another through the lookup cache. A GSTIN the portal refuses is recorded (a problem in the report,
   * asked again after a week) and the rest go on. The check stops at once without verified credentials, when the
   * portal refuses the sign-in or the provider is unreachable, and after several unexpected errors in a row; the rest
   * wait for the next check. One check per company runs at a time (409 while another runs).
   */
  async checkDue(companyId: string, opts: { limit?: number; now?: Date } = {}) {
    const limit = Math.max(1, Math.min(opts.limit ?? PARTY_GSTIN_ON_DEMAND_LIMIT, PARTY_GSTIN_CHECK_LIMIT));
    const release = await this.lock(companyId);
    try {
      return await this.runCheck(companyId, limit, opts.now ?? new Date());
    } finally {
      await release();
    }
  }

  private async runCheck(companyId: string, limit: number, now: Date) {
    const due = dueGstins(await this.rows(companyId, now));
    const result = { due: due.length, checked: 0, refused: 0, failed: 0, remaining: due.length, stopped: null as string | null, failures: [] as { gstin: string; message: string }[] };
    if (!due.length) return result;
    if (!(await this.checkingRegistration(companyId))) {
      result.stopped = NO_CREDENTIALS;
      return result;
    }
    let errorsInARow = 0;
    for (const gstin of due.slice(0, limit)) {
      try {
        await this.portal.lookupGstin(companyId, gstin);
        await this.prisma.gstinCheckFailure.deleteMany({ where: { companyId, gstin } });
        result.checked += 1;
        errorsInARow = 0;
        continue;
      } catch (error) {
        const message = error instanceof HttpException ? errorText(error) : error instanceof Error ? error.message : String(error);
        const cause = error instanceof HttpException && error.cause instanceof GspError ? error.cause : null;
        if (result.failures.length < MAX_FAILURES_LISTED) result.failures.push({ gstin, message });
        const systemic =
          (cause && (SYSTEMIC_CODES.has(cause.code) || cause.code.startsWith('AUTH-') || cause.retryable)) ||
          (error instanceof HttpException && !cause) ||
          (error instanceof HttpException && error.getStatus() >= 500);
        if (cause && !systemic) {
          // The portal's answer about this GSTIN (not registered, or refused): a problem to show, asked again in a week.
          const data = { errorCode: cause.code, errorMessage: message.slice(0, 1000), failedAt: new Date() };
          await this.prisma.gstinCheckFailure.upsert({ where: { companyId_gstin: { companyId, gstin } }, create: { companyId, gstin, ...data }, update: data });
          result.refused += 1;
          errorsInARow = 0;
          continue;
        }
        result.failed += 1;
        errorsInARow += 1;
        if (systemic || errorsInARow >= MAX_ERRORS_IN_A_ROW) {
          result.stopped = systemic ? message : `Stopped after ${errorsInARow} errors in a row: ${message}`;
          break;
        }
      }
    }
    result.remaining = Math.max(0, due.length - result.checked - result.refused);
    if (result.checked || result.refused || result.failed) {
      this.logger.log(`Party GSTIN check for ${companyId}: ${result.checked} checked, ${result.refused} refused by the portal, ${result.failed} failed, ${result.remaining} left`);
    }
    if (result.stopped) this.logger.warn(`Party GSTIN check for ${companyId} stopped: ${result.stopped}`);
    return result;
  }

  /** Companies whose books are active with a GSTIN whose portal credentials are verified; read with system access by the nightly run. */
  async companiesThatCanCheck(): Promise<string[]> {
    const [rows, books] = await Promise.all([
      this.prisma.gstRegistration.findMany({ where: { isActive: true, gspVerifiedAt: { not: null }, gspProvider: { not: null } }, select: { companyId: true }, distinct: ['companyId'] }),
      this.prisma.accountingSettings.findMany({ where: { status: AccountingBooksStatus.ACTIVE }, select: { companyId: true } }),
    ]);
    const active = new Set(books.map((b) => b.companyId));
    return rows.map((r) => r.companyId).filter((id) => active.has(id));
  }

  /** How the company uses the GST portal over the last `days`: by operation, by day (in the company's time zone), by GSTIN, and the latest failures. */
  async usage(companyId: string, days = 30, now = new Date()) {
    const span = Math.max(1, Math.min(Math.floor(days), 365));
    const since = new Date(now.getTime() - span * 24 * 60 * 60 * 1000);
    const where: Prisma.GspRequestWhereInput = { companyId, createdAt: { gte: since } };
    const regional = await this.prisma.tenantRegionalSettings.findUnique({ where: { companyId }, select: { timeZone: true } });
    const tz = safeTimeZone(regional?.timeZone);
    const [byOperation, byDay, failures, registrations] = await Promise.all([
      this.prisma.gspRequest.groupBy({ by: ['operation', 'success'], where, _count: { _all: true }, _avg: { durationMs: true } }),
      this.prisma.$queryRaw<{ day: string; calls: bigint; failed: bigint }[]>(Prisma.sql`
        SELECT to_char(created_at AT TIME ZONE ${tz}, 'YYYY-MM-DD') AS day, count(*) AS calls, count(*) FILTER (WHERE NOT success) AS failed
        FROM gsp_requests WHERE company_id = ${companyId}::uuid AND created_at >= ${since.toISOString()}::timestamptz
        GROUP BY 1 ORDER BY 1`),
      this.prisma.gspRequest.findMany({
        where: { ...where, success: false },
        orderBy: { createdAt: 'desc' },
        take: RECENT_FAILURES,
        select: { id: true, operation: true, provider: true, errorCode: true, errorMessage: true, durationMs: true, createdAt: true, registration: { select: { gstin: true } } },
      }),
      this.prisma.gspRequest.groupBy({ by: ['registrationId'], where, _count: { _all: true } }),
    ]);
    const ops = new Map<string, { operation: string; calls: number; failed: number; totalMs: number }>();
    for (const g of byOperation) {
      const op = ops.get(g.operation) ?? { operation: g.operation, calls: 0, failed: 0, totalMs: 0 };
      op.calls += g._count._all;
      if (!g.success) op.failed += g._count._all;
      op.totalMs += (g._avg.durationMs ?? 0) * g._count._all;
      ops.set(g.operation, op);
    }
    const operations = [...ops.values()]
      .map((o) => ({ operation: o.operation, calls: o.calls, failed: o.failed, successRate: o.calls ? Math.round(((o.calls - o.failed) / o.calls) * 1000) / 10 : null, avgMs: o.calls ? Math.round(o.totalMs / o.calls) : null }))
      .sort((a, b) => b.calls - a.calls);
    const calls = operations.reduce((a, o) => a + o.calls, 0);
    const failed = operations.reduce((a, o) => a + o.failed, 0);
    const totalMs = [...ops.values()].reduce((a, o) => a + o.totalMs, 0);
    const registrationIds = registrations.map((r) => r.registrationId).filter((id): id is string => Boolean(id));
    const gstins = registrationIds.length ? await this.prisma.gstRegistration.findMany({ where: { companyId, id: { in: registrationIds } }, select: { id: true, gstin: true } }) : [];
    const gstinOf = new Map(gstins.map((g) => [g.id, g.gstin]));
    return {
      days: span,
      since: since.toISOString(),
      timeZone: tz,
      totals: { calls, failed, successRate: calls ? Math.round(((calls - failed) / calls) * 1000) / 10 : null, avgMs: calls ? Math.round(totalMs / calls) : null },
      operations,
      byDay: byDay.map((d) => ({ day: d.day, calls: Number(d.calls), failed: Number(d.failed) })),
      byRegistration: registrations.map((r) => ({ registrationId: r.registrationId, gstin: r.registrationId ? (gstinOf.get(r.registrationId) ?? null) : null, calls: r._count._all })).sort((a, b) => b.calls - a.calls),
      recentFailures: failures.map((f) => ({ id: f.id, operation: f.operation, provider: f.provider, gstin: f.registration?.gstin ?? null, errorCode: f.errorCode, errorMessage: f.errorMessage, durationMs: f.durationMs, at: f.createdAt.toISOString() })),
    };
  }

  /** Every active customer (through its shop) and supplier (not deleted) of the company whose tax id is a GSTIN, joined to the portal's last answer. */
  private async rows(companyId: string, now: Date): Promise<PartyGstinRow[]> {
    const [customers, suppliers] = await Promise.all([
      this.prisma.customer.findMany({ where: { shop: { companyId }, isActive: true, taxId: { not: null } }, select: { id: true, customerName: true, customerCode: true, taxId: true }, orderBy: { customerName: 'asc' } }),
      this.prisma.supplier.findMany({ where: { companyId, isActive: true, deletedAt: null, taxId: { not: null } }, select: { id: true, supplierName: true, supplierCode: true, taxId: true }, orderBy: { supplierName: 'asc' } }),
    ]);
    const parties = [
      ...customers.map((c) => ({ partyType: 'CUSTOMER' as const, partyId: c.id, partyName: c.customerName, partyCode: c.customerCode, gstin: normaliseGstin(c.taxId) })),
      ...suppliers.map((s) => ({ partyType: 'SUPPLIER' as const, partyId: s.id, partyName: s.supplierName, partyCode: s.supplierCode, gstin: normaliseGstin(s.taxId) })),
    ].filter((p): p is typeof p & { gstin: string } => Boolean(p.gstin));
    const valid = [...new Set(parties.map((p) => p.gstin).filter((g) => isValidGstin(g)))];
    const [lookups, failures] = valid.length
      ? await Promise.all([this.prisma.gstinLookup.findMany({ where: { companyId, gstin: { in: valid } } }), this.prisma.gstinCheckFailure.findMany({ where: { companyId, gstin: { in: valid } } })])
      : [[], []];
    const lookupOf = new Map(lookups.map((l) => [l.gstin, l]));
    const failureOf = new Map(failures.map((f) => [f.gstin, f]));
    return parties.map((p) => {
      const lookup = lookupOf.get(p.gstin) ?? null;
      const failure = failureOf.get(p.gstin) ?? null;
      const state = gstinState(p.gstin, lookup, failure);
      const answeredAt = state === 'REFUSED' ? failure!.failedAt : (lookup?.checkedAt ?? null);
      return {
        ...p,
        state,
        stale: Boolean(answeredAt) && now.getTime() - answeredAt!.getTime() >= GSTIN_LOOKUP_FRESH_MS,
        legalName: lookup?.legalName ?? null,
        tradeName: lookup?.tradeName ?? null,
        cancelledOn: state === 'REFUSED' ? null : (lookup?.cancelledOn?.toISOString().slice(0, 10) ?? null),
        checkedAt: answeredAt?.toISOString() ?? null,
        error: state === 'REFUSED' ? failure!.errorMessage : null,
      };
    });
  }

  private checkingRegistration(companyId: string) {
    return this.prisma.gstRegistration.findFirst({ where: { companyId, isActive: true, gspVerifiedAt: { not: null }, gspProvider: { not: null } }, select: { id: true } });
  }

  /** The company's check lock in Redis (shared by the API and the nightly worker); 409 while another check holds it. */
  private async lock(companyId: string): Promise<() => Promise<void>> {
    const redis = this.redis;
    const key = `${PARTY_GSTIN_QUEUE}:lock:${companyId}`;
    const token = randomUUID();
    const taken = await redis.set(key, token, 'PX', LOCK_TTL_MS, 'NX');
    if (taken !== 'OK') throw new ConflictException('A check of party GSTINs is already running for this company; try again when it finishes');
    return async () => {
      try {
        await redis.eval("if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end", 1, key, token);
      } catch (err) {
        this.logger.warn(`Could not release the party GSTIN check lock for ${companyId}: ${err instanceof Error ? err.message : String(err)}`);
      }
    };
  }
}

/** Due a check: never answered, or answered a week ago or more (mistyped GSTINs are never sent). */
function isDue(r: PartyGstinRow) {
  return r.state !== 'INVALID' && (r.state === 'UNCHECKED' || r.stale);
}

/** The distinct GSTINs due, never answered first, then the longest since the portal's last answer. */
function dueGstins(rows: PartyGstinRow[]): string[] {
  const at = new Map<string, number>();
  for (const r of rows.filter(isDue)) {
    const t = r.checkedAt ? new Date(r.checkedAt).getTime() : -Infinity;
    at.set(r.gstin, Math.min(at.get(r.gstin) ?? Infinity, t));
  }
  return [...at.entries()].sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0])).map(([g]) => g);
}
