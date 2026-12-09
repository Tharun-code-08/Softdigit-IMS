import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, Prisma, RoleName, SubscriptionPlan, WorkspaceMailStatus } from '@prisma/client';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '../../common/cache/redis.provider';
import {
  normalizeWorkspaceMailName,
  suggestWorkspaceMailName,
  workspaceMailNameMessage,
  workspaceMailNameProblem,
} from '../../common/mail/workspace-mail-name';
import { isSubscriptionEntitled, planAllowsFeature, planNeededFor, WORKSPACE_MAIL_DAILY_CAP } from '../../common/plans/plan-config';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { WorkspaceNoticesService } from './workspace-notices.service';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { ClaimWorkspaceMailDto, UpdateWorkspaceMailDto } from './dto/workspace-mail.dto';
import { normalizeSenderEmail, type ResolvedWorkspaceAddressSender } from './email-sender.constants';

const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** The Indian calendar day (UTC+5:30) a moment falls on, as YYYY-MM-DD: the cap's day. */
export function workspaceMailDay(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

/**
 * When a workspace's address is paused by itself: over the last `windowDays`, at least `min`
 * permanent bounces (or spam complaints) AND at least `rate` of what it sent. The minimums
 * keep one bad address in a handful of emails from pausing a small sender. The mail provider
 * reviews the whole account at 5% bounces and 0.1% complaints, so one workspace is stopped
 * before it can move those numbers for everyone.
 */
export const WORKSPACE_MAIL_PAUSE = {
  windowDays: 7,
  bounce: { min: 5, rate: 0.05 },
  complaint: { min: 2, rate: 0.005 },
} as const;

export type WorkspaceMailCounts = { sent: number; delivered: number; bounced: number; complained: number };

const dayToDate = (day: string) => new Date(`${day}T00:00:00.000Z`);

export type WorkspaceSenderLookup =
  | { sender: ResolvedWorkspaceAddressSender; blocked?: undefined }
  /** The workspace has an address switched on for sending, but may not send from it now. */
  | { sender?: undefined; blocked: string };

/**
 * A workspace's address on the platform's mail domain (name@WORKSPACE_MAIL_DOMAIN): claiming
 * the name, deciding whether workspace mail goes from it, and the daily cap on what it sends.
 * Mail from it goes through the platform's own mail provider, in the platform's name, which
 * is why it is limited to paid plans, capped per day and guarded by the name rules.
 */
@Injectable()
export class WorkspaceMailService {
  private readonly logger = new Logger(WorkspaceMailService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @Optional() @Inject(REDIS_CLIENT) private readonly redis: Redis | null = null,
    // By forwardRef: see the import ring described in EmailSenderService's constructor.
    @Optional() @Inject(forwardRef(() => WorkspaceNoticesService)) private readonly notices: WorkspaceNoticesService | null = null,
  ) {}

  /** The mail domain workspace addresses live on; null turns the feature off. */
  domain(): string | null {
    const raw = this.config.get<string>('WORKSPACE_MAIL_DOMAIN') ?? process.env.WORKSPACE_MAIL_DOMAIN ?? '';
    const domain = String(raw).trim().toLowerCase();
    return domain || null;
  }

  /** Whether mail sent to workspace addresses is received (the inbound topic and bucket are configured). */
  inboundEnabled(): boolean {
    const read = (key: string) => String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
    return Boolean(this.domain() && read('SES_INBOUND_TOPIC_ARN') && read('MAIL_INBOUND_BUCKET'));
  }

  /**
   * The workspaces that own these recipient addresses: the ones on the mail domain whose name
   * is a live address (a paused address still receives). Looks across every workspace, so it
   * needs system access.
   */
  async findByRecipients(recipients: string[]) {
    const domain = this.domain();
    if (!domain) return [];
    const names = [
      ...new Set(
        recipients
          .map((recipient) => String(recipient ?? '').trim().toLowerCase())
          .filter((recipient) => recipient.endsWith(`@${domain}`))
          .map((recipient) => recipient.slice(0, -domain.length - 1)),
      ),
    ].filter(Boolean);
    if (!names.length) return [];
    const rows = await this.prisma.workspaceMailAddress.findMany({
      where: { name: { in: names }, status: { not: WorkspaceMailStatus.RELEASED }, companyId: { not: null } },
    });
    return rows.map((row) => ({ companyId: row.companyId!, name: row.name, email: `${row.name}@${domain}`, displayName: row.displayName, forwardToEmail: row.forwardToEmail }));
  }

  private platformMailConfigured(): boolean {
    const read = (key: string) => String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
    return ['json', 'ses'].includes(read('MAIL_TRANSPORT')) || Boolean(read('SMTP_HOST'));
  }

  private companyId(user: RequestUser): string {
    if (!user.companyId) throw new BadRequestException('Company context is required');
    return user.companyId;
  }

  private async entitlement(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { companyName: true, subscriptionPlan: true, subscriptionStatus: true, trialEndsAt: true, subscriptionEndsAt: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const allowed = isSubscriptionEntitled(company) && planAllowsFeature(company.subscriptionPlan, 'workspace_mail');
    return { company, allowed, dailyCap: allowed ? WORKSPACE_MAIL_DAILY_CAP[company.subscriptionPlan] : 0 };
  }

  private liveAddress(companyId: string) {
    return this.prisma.workspaceMailAddress.findFirst({ where: { companyId, status: { not: WorkspaceMailStatus.RELEASED } } });
  }

  private toDto(row: { id: string; name: string; displayName: string; forwardToEmail: string; status: WorkspaceMailStatus; useForSending: boolean; suspendedReason: string | null; createdAt: Date }, domain: string | null) {
    return {
      id: row.id,
      name: row.name,
      email: domain ? `${row.name}@${domain}` : null,
      displayName: row.displayName,
      forwardToEmail: row.forwardToEmail,
      status: row.status,
      useForSending: row.useForSending,
      suspendedReason: row.suspendedReason,
      createdAt: row.createdAt,
    };
  }

  /** Everything the settings card needs: whether the feature is on, the plan, the address and today's use. */
  async overview(user: RequestUser) {
    const companyId = this.companyId(user);
    const domain = this.domain();
    const [{ company, allowed }, row] = await Promise.all([this.entitlement(companyId), this.liveAddress(companyId)]);
    const plan = company.subscriptionPlan;
    return {
      available: Boolean(domain) && this.platformMailConfigured(),
      domain,
      planAllowed: allowed,
      requiredPlan: planNeededFor('workspace_mail'),
      canClaim: user.role === RoleName.OWNER,
      dailyCap: allowed ? WORKSPACE_MAIL_DAILY_CAP[plan] : WORKSPACE_MAIL_DAILY_CAP[SubscriptionPlan.PRO],
      sentToday: row ? await this.sentToday(companyId) : 0,
      suggestion: row ? '' : suggestWorkspaceMailName(company.companyName),
      defaultForwardTo: user.email,
      address: row ? this.toDto(row, domain) : null,
    };
  }

  /** Whether a name can be claimed. Looks across every workspace, and says only yes or no. */
  async availability(rawName: string) {
    const name = normalizeWorkspaceMailName(rawName);
    const problem = workspaceMailNameProblem(name);
    if (problem) return { name, available: false, message: workspaceMailNameMessage(problem) };
    const taken = await TenantContext.runWithSystemAccess(() =>
      this.prisma.workspaceMailAddress.findUnique({ where: { name }, select: { id: true } }),
    );
    return taken ? { name, available: false, message: 'This name is already taken.' } : { name, available: true, message: null };
  }

  /** The owner picks the name once; a different name later goes through support. */
  async claim(user: RequestUser, dto: ClaimWorkspaceMailDto) {
    const companyId = this.companyId(user);
    const domain = this.domain();
    if (!domain || !this.platformMailConfigured()) throw new BadRequestException('Softdigit addresses are not available yet.');
    if (user.role !== RoleName.OWNER) throw new ForbiddenException('Only the workspace owner can choose the address.');
    const { company, allowed } = await this.entitlement(companyId);
    if (!allowed) throw new ForbiddenException(`A Softdigit address requires ${planNeededFor('workspace_mail')}. Upgrade from Settings → Upgrade.`);

    const name = normalizeWorkspaceMailName(dto.name);
    const problem = workspaceMailNameProblem(name);
    if (problem) throw new BadRequestException(workspaceMailNameMessage(problem));
    if (await this.liveAddress(companyId)) {
      throw new ConflictException('Your workspace already has an address. Contact support to change it.');
    }

    let row;
    try {
      row = await this.prisma.workspaceMailAddress.create({
        data: {
          name,
          companyId,
          displayName: dto.displayName?.trim() || company.companyName,
          forwardToEmail: normalizeSenderEmail(dto.forwardToEmail ?? user.email),
          claimedById: user.id,
        },
      });
    } catch (error) {
      // The name index spans every workspace; the per-company index catches two claims at once.
      if (p2002(error)) throw new ConflictException('This name is already taken.');
      throw error;
    }
    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'WORKSPACE_MAIL_ADDRESS',
      entityId: row.id,
      newValues: { email: `${name}@${domain}`, forwardToEmail: row.forwardToEmail },
    });
    this.logger.log(`Workspace address ${name}@${domain} claimed by company ${companyId}`);
    return this.toDto(row, domain);
  }

  async update(user: RequestUser, dto: UpdateWorkspaceMailDto) {
    const companyId = this.companyId(user);
    const row = await this.liveAddress(companyId);
    if (!row) throw new NotFoundException('Your workspace has no Softdigit address yet.');
    const updated = await this.prisma.workspaceMailAddress.update({
      where: { id: row.id },
      data: {
        displayName: dto.displayName?.trim() || undefined,
        forwardToEmail: dto.forwardToEmail ? normalizeSenderEmail(dto.forwardToEmail) : undefined,
        useForSending: dto.useForSending ?? undefined,
      },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'WORKSPACE_MAIL_ADDRESS',
      entityId: row.id,
      oldValues: { displayName: row.displayName, forwardToEmail: row.forwardToEmail, useForSending: row.useForSending },
      newValues: { displayName: updated.displayName, forwardToEmail: updated.forwardToEmail, useForSending: updated.useForSending },
    });
    return this.toDto(updated, this.domain());
  }

  /**
   * The workspace's address as a sender. Null when the workspace does not send from one (no
   * address, switched off, or the feature is off): the caller then uses the workspace's own
   * mail server. `blocked` when it would send from one but may not right now.
   */
  async resolveSender(companyId: string): Promise<WorkspaceSenderLookup | null> {
    const domain = this.domain();
    if (!domain) return null;
    const row = await this.prisma.workspaceMailAddress.findFirst({
      where: { companyId, useForSending: true, status: { not: WorkspaceMailStatus.RELEASED } },
    });
    if (!row) return null;
    if (row.status === WorkspaceMailStatus.SUSPENDED) {
      return { blocked: 'Sending from your Softdigit address is paused. Contact support, or connect your own mail server in Settings > Customization > Email Notifications.' };
    }
    const { allowed, dailyCap } = await this.entitlement(companyId);
    if (!allowed) {
      return { blocked: `Your Softdigit address needs ${planNeededFor('workspace_mail')}. Upgrade, or connect your own mail server in Settings > Customization > Email Notifications.` };
    }
    const email = `${row.name}@${domain}`;
    return {
      sender: {
        mode: 'workspace_address',
        senderId: row.id,
        companyId,
        fromEmail: email,
        fromName: row.displayName,
        // With receiving set up, a reply comes to the address itself: it is kept as a
        // conversation and a copy goes to the owner's inbox. Without it, straight to that inbox.
        replyTo: this.inboundEnabled() ? email : row.forwardToEmail,
        senderEmail: email,
        displayName: row.displayName,
        dailyCap,
      },
    };
  }

  /**
   * Adds the provider's counts for one workspace and day. Called from the provider's webhook,
   * with system access. A company that no longer exists is ignored.
   */
  async addStats(companyId: string, day: string, counts: Partial<WorkspaceMailCounts>): Promise<void> {
    const add = { sent: counts.sent ?? 0, delivered: counts.delivered ?? 0, bounced: counts.bounced ?? 0, complained: counts.complained ?? 0 };
    if (!add.sent && !add.delivered && !add.bounced && !add.complained) return;
    const where = { companyId_day: { companyId, day: dayToDate(day) } };
    const increment = { sent: { increment: add.sent }, delivered: { increment: add.delivered }, bounced: { increment: add.bounced }, complained: { increment: add.complained } };
    try {
      await this.prisma.workspaceMailStats.upsert({ where, create: { companyId, day: dayToDate(day), ...add }, update: increment });
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError)) throw error;
      // Two events for a new day at once: the other one created the row.
      if (error.code === 'P2002') await this.prisma.workspaceMailStats.update({ where, data: increment });
      else if (error.code !== 'P2003') throw error;
    }
  }

  /** The workspace's counts over the pause window (today and the days before it). */
  async recentStats(companyId: string, now = new Date()): Promise<WorkspaceMailCounts> {
    const since = dayToDate(workspaceMailDay(new Date(now.getTime() - (WORKSPACE_MAIL_PAUSE.windowDays - 1) * 86_400_000)));
    const totals = await this.prisma.workspaceMailStats.aggregate({
      where: { companyId, day: { gte: since } },
      _sum: { sent: true, delivered: true, bounced: true, complained: true },
    });
    return { sent: totals._sum.sent ?? 0, delivered: totals._sum.delivered ?? 0, bounced: totals._sum.bounced ?? 0, complained: totals._sum.complained ?? 0 };
  }

  /**
   * Pauses the workspace's address when its recent bounces or spam complaints pass
   * WORKSPACE_MAIL_PAUSE. Returns the reason when this call paused it, otherwise null.
   */
  async pauseIfUnhealthy(companyId: string): Promise<string | null> {
    const stats = await this.recentStats(companyId);
    // "Sent" events may be switched off at the provider; what was delivered or bounced was sent.
    const attempts = Math.max(stats.sent, stats.delivered + stats.bounced, 1);
    const { bounce, complaint, windowDays } = WORKSPACE_MAIL_PAUSE;
    let reason: string | null = null;
    if (stats.bounced >= bounce.min && stats.bounced / attempts >= bounce.rate) {
      reason = `too many emails went to addresses that do not exist (${stats.bounced} of ${attempts} in the last ${windowDays} days)`;
    } else if (stats.complained >= complaint.min && stats.complained / attempts >= complaint.rate) {
      reason = `too many recipients marked the emails as spam (${stats.complained} of ${attempts} in the last ${windowDays} days)`;
    }
    if (!reason) return null;
    return (await this.suspend(companyId, reason)) ? reason : null;
  }

  /** Pauses sending from the workspace's address. False when there was no active address to pause. */
  async suspend(companyId: string, reason: string): Promise<boolean> {
    const result = await this.prisma.workspaceMailAddress.updateMany({
      where: { companyId, status: WorkspaceMailStatus.ACTIVE },
      data: { status: WorkspaceMailStatus.SUSPENDED, suspendedReason: reason.slice(0, 500) },
    });
    if (result.count > 0) {
      this.logger.warn(`Workspace address of company ${companyId} paused: ${reason}`);
      void this.tellOwners(companyId, WorkspaceMailStatus.SUSPENDED, (address) => ({ type: 'mail_paused', address, reason: reason.slice(0, 500) }));
    }
    return result.count > 0;
  }

  /** Email plan slice 6: the workspace's owners and administrators hear when their address is paused or resumed. */
  private async tellOwners(
    companyId: string,
    status: WorkspaceMailStatus,
    build: (address: string | null) => { type: 'mail_paused'; address: string | null; reason: string } | { type: 'mail_resumed'; address: string | null },
  ): Promise<void> {
    if (!this.notices) return;
    try {
      const row = await this.prisma.workspaceMailAddress.findFirst({ where: { companyId, status }, select: { name: true } });
      const domain = this.domain();
      await this.notices.notify(companyId, build(row && domain ? `${row.name}@${domain}` : null));
    } catch (error) {
      this.logger.warn(`Could not tell company ${companyId} about its address: ${(error as Error).message}`);
    }
  }

  /**
   * Lets a paused address send again and starts its counts afresh: with the old counts kept,
   * the very next bounce would pause it again.
   */
  async resume(companyId: string): Promise<boolean> {
    const result = await this.prisma.workspaceMailAddress.updateMany({
      where: { companyId, status: WorkspaceMailStatus.SUSPENDED },
      data: { status: WorkspaceMailStatus.ACTIVE, suspendedReason: null },
    });
    if (result.count > 0) {
      await this.prisma.workspaceMailStats.deleteMany({ where: { companyId } });
      this.logger.log(`Workspace address of company ${companyId} resumed`);
      void this.tellOwners(companyId, WorkspaceMailStatus.ACTIVE, (address) => ({ type: 'mail_resumed', address }));
    }
    return result.count > 0;
  }

  /** Platform admin: every live address with its workspace and recent counts. */
  async listForPlatform() {
    return TenantContext.runWithSystemAccess(async () => {
      const domain = this.domain();
      const rows = await this.prisma.workspaceMailAddress.findMany({
        where: { status: { not: WorkspaceMailStatus.RELEASED }, companyId: { not: null } },
        include: { company: { select: { companyName: true, companyCode: true, subscriptionPlan: true } } },
        orderBy: [{ status: 'desc' }, { createdAt: 'desc' }],
        take: 500,
      });
      return Promise.all(
        rows.map(async (row) => ({
          ...this.toDto(row, domain),
          companyId: row.companyId,
          companyName: row.company?.companyName ?? null,
          companyCode: row.company?.companyCode ?? null,
          plan: row.company?.subscriptionPlan ?? null,
          last7Days: await this.recentStats(row.companyId!),
        })),
      );
    });
  }

  private capKey(companyId: string): string {
    return `workspace-mail:sent:${companyId}:${workspaceMailDay()}`;
  }

  async sentToday(companyId: string): Promise<number> {
    if (!this.redis) return 0;
    try {
      return Number(await this.redis.get(this.capKey(companyId))) || 0;
    } catch {
      return 0;
    }
  }

  /**
   * Counts `recipients` against today's cap before a send, refusing when it would pass the
   * cap. Counting first means two sends at once cannot both slip under it. If the counter
   * store is unreachable the send goes ahead: mail must not stop because a counter did.
   */
  async reserve(sender: ResolvedWorkspaceAddressSender, recipients: number): Promise<void> {
    if (!this.redis) return;
    const key = this.capKey(sender.companyId);
    let total: number;
    try {
      total = await this.redis.incrby(key, recipients);
      if (total === recipients) await this.redis.expire(key, 2 * 86_400);
    } catch (err) {
      this.logger.warn(`Daily mail counter unavailable for company ${sender.companyId}: ${(err as Error).message}`);
      return;
    }
    if (total > sender.dailyCap) {
      await this.release(sender, recipients);
      throw new HttpException(
        `Your workspace has reached today's limit of ${sender.dailyCap} emails from its Softdigit address. Sending resumes tomorrow.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
  }

  /** Gives back what a failed send reserved. */
  async release(sender: ResolvedWorkspaceAddressSender, recipients: number): Promise<void> {
    if (!this.redis) return;
    try {
      await this.redis.decrby(this.capKey(sender.companyId), recipients);
    } catch {
      // The count is a little high until the day ends; never worth failing a caller for.
    }
  }
}
