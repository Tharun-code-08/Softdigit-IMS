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
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { ClaimWorkspaceMailDto, UpdateWorkspaceMailDto } from './dto/workspace-mail.dto';
import { normalizeSenderEmail, type ResolvedWorkspaceAddressSender } from './email-sender.constants';

const p2002 = (error: unknown) => error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002';

/** The Indian calendar day (UTC+5:30) a moment falls on, as YYYY-MM-DD: the cap's day. */
export function workspaceMailDay(now = new Date()): string {
  return new Date(now.getTime() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}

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
  ) {}

  /** The mail domain workspace addresses live on; null turns the feature off. */
  domain(): string | null {
    const raw = this.config.get<string>('WORKSPACE_MAIL_DOMAIN') ?? process.env.WORKSPACE_MAIL_DOMAIN ?? '';
    const domain = String(raw).trim().toLowerCase();
    return domain || null;
  }

  private platformMailConfigured(): boolean {
    const read = (key: string) => String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
    return read('MAIL_TRANSPORT') === 'json' || Boolean(read('SMTP_HOST'));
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
        // Replies reach a person until the in-app inbox receives mail for the address.
        replyTo: row.forwardToEmail,
        senderEmail: email,
        displayName: row.displayName,
        dailyCap,
      },
    };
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
