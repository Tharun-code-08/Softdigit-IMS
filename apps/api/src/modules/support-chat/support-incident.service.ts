import { Injectable, Logger, Optional } from '@nestjs/common';
import { SupportIncidentStatus, type SupportEscalation } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { EmbeddingService, similarity } from '../agent-platform/free-answers/embedding.service';
import type { SupportNotifierService } from './support-notifier.service';
import { clusterTickets, countCompanies, signatureOf, type ClusterInput } from './support-incident';

const LOOKBACK_HOURS = 48;
const TAKE = 100;
/** An incident whose members have all been resolved for this long is closed, whatever the sweep's last look said. */
const GRACE_MINUTES = 30;
/** How close a fresh ticket's meaning must sit to a member's for the ticket to join the pattern straight away. */
const FRESH_MATCH = 0.86;

/**
 * Turns a crowd of similar hand-overs into one known problem. Every sweep: the open tickets of the last two days are
 * clustered by what they say (vectors when embeddings are on, shared vocabulary when not); a cluster of three or more
 * tickets from two or more companies becomes or joins an incident, the platform admins are told once, and every member
 * ticket is stamped so its agent and the bot see a pattern instead of one customer's complaint.
 */
@Injectable()
export class SupportIncidentService {
  private readonly logger = new Logger(SupportIncidentService.name);
  /** A ticket's text is embedded at most once per process, however often the sweep runs over it. */
  private readonly vectorCache = new Map<string, Float32Array | null>();
  /** The patterns the admins have already been told about, in this process. */
  private readonly notified = new Set<string>();

  constructor(
    private readonly prisma: PrismaService,
    private readonly embeddings: EmbeddingService,
    @Optional() private readonly notifier?: SupportNotifierService,
  ) {}

  /** One sweep pass: cluster, stamp, notify, close. Returns how many new incidents were opened. */
  async detect(now = new Date()): Promise<number> {
    return TenantContext.runWithSystemAccess(async () => {
      const since = new Date(now.getTime() - LOOKBACK_HOURS * 3_600_000);
      const rows = await this.prisma.supportEscalation.findMany({
        where: { resolvedAt: null, createdAt: { gte: since } },
        include: { conversation: { select: { companyId: true } } },
        orderBy: { createdAt: 'desc' },
        take: TAKE,
      });
      const inputs: ClusterInput[] = [];
      for (const row of rows) inputs.push(await this.toInput(row));
      const clusters = clusterTickets(inputs);
      let opened = 0;
      for (const members of clusters) {
        const joined = await this.joinOrCreate(members, now);
        if (joined) opened += 1;
      }
      await this.closeSettled(now);
      return opened;
    });
  }

  /** The known incident a fresh ticket's text belongs to, if any: stamping at hand-over, without waiting for the sweep. */
  async matchFreshTicket(signature: string): Promise<string | null> {
    try {
      const open = await this.prisma.supportIncident.findMany({
        where: { status: SupportIncidentStatus.OPEN },
        include: { escalations: { where: { resolvedAt: null }, take: 1, orderBy: { createdAt: 'desc' }, select: { reason: true } } },
        take: 50,
      });
      if (open.length === 0) return null;
      const vector = await this.vectorOf(signature);
      for (const incident of open) {
        const member = incident.escalations[0];
        if (!member) continue;
        if (signature.trim().toLowerCase() === incident.signature.trim().toLowerCase()) return incident.id;
        const memberVector = await this.vectorOf(member.reason);
        if (memberVector && vector && similarity(memberVector, vector) >= FRESH_MATCH) return incident.id;
      }
      return null;
    } catch (err) {
      this.logger.warn(`Fresh ticket not matched to an incident: ${err instanceof Error ? err.message : String(err)}`);
      return null;
    }
  }

  /** The cluster's incident: an existing one when any member is already stamped, else a new row (and its alert). */
  private async joinOrCreate(members: ClusterInput[], now: Date): Promise<boolean> {
    const stamped = await this.prisma.supportEscalation.findFirst({
      where: { id: { in: members.map((member) => member.id) }, incidentId: { not: null } },
      select: { incidentId: true },
    });
    const companies = countCompanies(members);
    if (stamped?.incidentId) {
      await this.prisma.supportIncident.update({ where: { id: stamped.incidentId }, data: { lastSeenAt: now, status: SupportIncidentStatus.OPEN, resolvedAt: null, ticketCount: { increment: members.length - 1 } } });
      await this.stamp(members, stamped.incidentId);
      this.notify(stamped.incidentId, members, companies);
      return false;
    }
    const created = await this.prisma.supportIncident.create({
      data: { signature: signatureOf(members), category: members.find((member) => member.category)?.category ?? null, companies, ticketCount: members.length, firstSeenAt: now, lastSeenAt: now },
    });
    await this.stamp(members, created.id);
    this.notify(created.id, members, companies);
    return true;
  }

  /** Stamps the cluster's members that have no incident yet, so the agents and the bot see the pattern from now on. */
  private async stamp(members: ClusterInput[], incidentId: string): Promise<void> {
    await this.prisma.supportEscalation.updateMany({ where: { id: { in: members.map((member) => member.id) }, incidentId: null }, data: { incidentId } });
  }

  /** What one ticket says, and its meaning: the reason, with the AI's own summary beside it when there is one. */
  private async toInput(row: SupportEscalation & { conversation: { companyId: string } }): Promise<ClusterInput> {
    const signature = `${row.reason}${row.summary ? ` — ${row.summary}` : ''}`.slice(0, 300);
    const vector = await this.vectorOf(signature);
    return { id: row.id, companyId: row.conversation.companyId, category: row.category, signature, vector };
  }

  /** One embed per distinct text, remembered for the process's life (the sweep re-reads the same texts). */
  private async vectorOf(text: string): Promise<Float32Array | null> {
    const key = text.trim().slice(0, 400);
    if (this.vectorCache.has(key)) return this.vectorCache.get(key) ?? null;
    const vector = (await this.embeddings.embed(key).catch(() => null)) ?? null;
    if (this.vectorCache.size >= 500) this.vectorCache.delete(this.vectorCache.keys().next().value!);
    this.vectorCache.set(key, vector);
    return vector;
  }

  /** Tells the platform admins when a pattern gathers size; at most once per pattern in this process's life. */
  private notify(incidentId: string, members: ClusterInput[], companies: number): void {
    if (this.notified.has(incidentId) || companies < 2) return;
    this.notified.add(incidentId);
    const first = members[0]!;
    void this.notifier
      ?.incident({ id: first.id, companyId: first.companyId, priority: 'HIGH' as never }, members.length, companies, signatureOf(members))
      .catch((err: unknown) => this.logger.warn(`Incident alert not sent: ${err instanceof Error ? err.message : String(err)}`));
  }

  /** A pattern whose members have all been resolved for a while is closed; its story stays for the ops console. */
  private async closeSettled(now: Date): Promise<void> {
    const before = new Date(now.getTime() - GRACE_MINUTES * 60_000);
    await this.prisma.supportIncident.updateMany({
      where: { status: SupportIncidentStatus.OPEN, lastSeenAt: { lt: before }, escalations: { none: { resolvedAt: null } } },
      data: { status: SupportIncidentStatus.CLOSED, resolvedAt: now },
    });
  }
}
