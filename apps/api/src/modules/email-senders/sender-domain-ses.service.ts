import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, EmailSenderStatus, EmailSenderType, Prisma, RoleName } from '@prisma/client';
import { isMailboxAddress, DEFAULT_PLATFORM_FROM } from '../../common/mail/platform-sender';
import { WORKSPACE_MAIL_DAILY_CAP, isSubscriptionEntitled, planAllowsFeature, planNeededFor } from '../../common/plans/plan-config';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import {
  DKIM_TARGET_SUFFIX,
  MAIL_FROM_LABEL,
  SENDER_DOMAIN_CHECK_BATCH,
  SES_VERIFY_WINDOW_MS,
  type DnsRecord,
} from './own-domain.constants';
import { isPublicEmailDomain, parseEmailDomain, type ResolvedDomainSender } from './email-sender.constants';
import { SES_IDENTITY_CLIENT, SesIdentityAlreadyExistsError, type SesIdentityClient, type SesIdentityState } from './ses-identity.client';
import { WorkspaceMailService } from './workspace-mail.service';

const HOSTNAME = /^(?=.{4,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const DAY_MS = 24 * 60 * 60 * 1000;

type DomainRow = Prisma.EmailSenderDomainGetPayload<object>;

export type OwnDomainStatus = 'pending' | 'verified' | 'failed';

/** What the settings page shows for a domain connected through the platform's mail provider. */
export type OwnDomainSetup = {
  domain: string;
  method: 'ses_dkim';
  status: OwnDomainStatus;
  verifiedForSending: boolean;
  dkimStatus: string | null;
  mailFromStatus: string | null;
  checkedAt: Date | null;
  error: string | null;
  records: DnsRecord[];
};

export type OwnDomainLookup = { sender?: ResolvedDomainSender; blockedKind?: 'paused'; blocked?: string };

const isP2002 = (error: unknown) => (error as { code?: string } | undefined)?.code === 'P2002';

/** True when two domain names are the same, or one is inside the other (acme.com, mail.acme.com). */
export function domainsOverlap(a: string, b: string): boolean {
  return a === b || a.endsWith(`.${b}`) || b.endsWith(`.${a}`);
}

/**
 * Sending from a workspace's own domain through the platform's mail provider (mail plan 3.2).
 *
 * The provider's account is shared by every workspace, so ownership of a domain is decided here and in the
 * database, never by the provider: a domain belongs to one workspace (a unique index across workspaces),
 * an identity the provider already holds is never taken over, and mail goes out only from an address on
 * exactly the domain the provider itself reports as verified for that workspace.
 */
@Injectable()
export class SenderDomainSesService {
  private readonly logger = new Logger(SenderDomainSesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
    @Inject(SES_IDENTITY_CLIENT) private readonly ses: SesIdentityClient,
    // By forwardRef: see the import ring described in EmailSenderService's constructor.
    @Optional() @Inject(forwardRef(() => WorkspaceMailService)) private readonly workspaceMail: WorkspaceMailService | null = null,
  ) {}

  private env(key: string): string {
    return String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
  }

  private system<T>(fn: () => Promise<T>) {
    return TenantContext.runWithSystemAccess(fn);
  }

  /** The switch for this whole feature. Off until the AWS permissions are in place and the owner decides. */
  enabled(): boolean {
    return this.env('OWN_DOMAIN_SENDING_ENABLED').toLowerCase() === 'true';
  }

  private assertEnabled() {
    if (!this.enabled()) throw new ServiceUnavailableException('Sending from your own domain through SoftdigitIMS is not available yet.');
  }

  private companyId(user: RequestUser): string {
    if (!user.companyId) throw new BadRequestException('Company context is required');
    return user.companyId;
  }

  /** The domains the platform sends from itself: nobody else may claim them, nor a parent or a subdomain of them. */
  private platformDomains(): string[] {
    const fromAddress = (address: string) => parseEmailDomain(address.includes('<') ? (/<([^>]+)>/.exec(address)?.[1] ?? '') : address);
    const names = [
      'softdigitconsulting.com',
      this.env('WORKSPACE_MAIL_DOMAIN').toLowerCase(),
      isMailboxAddress(this.env('MAIL_FROM')) ? fromAddress(this.env('MAIL_FROM')) : '',
      fromAddress(DEFAULT_PLATFORM_FROM),
      fromAddress(this.env('MARKETING_FROM')),
    ];
    return [...new Set(names.filter(Boolean))];
  }

  /** The name as a domain, or why it cannot be one the workspace may send from. */
  private cleanDomain(raw: string): string {
    const domain = String(raw ?? '').trim().toLowerCase().replace(/\.$/, '');
    if (!HOSTNAME.test(domain)) throw new BadRequestException('Enter a domain such as acme.in, without an @ or a web address.');
    if (isPublicEmailDomain(domain)) throw new BadRequestException('A public mail service such as Gmail cannot be connected: only a domain you own.');
    if (this.platformDomains().some((p) => domainsOverlap(domain, p))) {
      throw new BadRequestException('This domain is used by SoftdigitIMS itself and cannot be connected.');
    }
    return domain;
  }

  private async entitlement(companyId: string) {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true, subscriptionStatus: true, trialEndsAt: true, subscriptionEndsAt: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    const allowed = isSubscriptionEntitled(company) && planAllowsFeature(company.subscriptionPlan, 'workspace_mail');
    return { allowed, dailyCap: allowed ? WORKSPACE_MAIL_DAILY_CAP[company.subscriptionPlan] : 0 };
  }

  /** Whether the settings page offers this, and whether the workspace's plan includes it. */
  async availability(companyId: string): Promise<{ enabled: boolean; allowed: boolean }> {
    if (!this.enabled()) return { enabled: false, allowed: false };
    return { enabled: true, allowed: (await this.entitlement(companyId)).allowed };
  }

  // ---- what the owner sees ------------------------------------------------------------------------

  private records(row: DomainRow): DnsRecord[] {
    const domain = row.domain;
    const list: DnsRecord[] = row.dkimTokens.map((token) => ({
      purpose: 'dkim' as const,
      type: 'CNAME' as const,
      host: `${token}._domainkey.${domain}`,
      // The provider names the zone; the fallback is what its records in Mumbai point at today.
      value: `${token}.${row.dkimHostedZone || DKIM_TARGET_SUFFIX}`,
      required: true,
    }));
    const region = this.ses.region();
    const mailFrom = row.mailFromDomain ?? `${MAIL_FROM_LABEL}.${domain}`;
    if (region) {
      list.push({ purpose: 'mail_from_mx', type: 'MX', host: mailFrom, value: `feedback-smtp.${region}.amazonses.com`, priority: 10, required: false });
    }
    list.push({ purpose: 'mail_from_spf', type: 'TXT', host: mailFrom, value: 'v=spf1 include:amazonses.com ~all', required: false });
    list.push({ purpose: 'dmarc', type: 'TXT', host: `_dmarc.${domain}`, value: 'v=DMARC1; p=none;', required: false });
    return list;
  }

  /** What the settings page shows for a domain connected through the provider. */
  describe(row: DomainRow): OwnDomainSetup {
    const status: OwnDomainStatus = row.verifiedForSending ? 'verified' : row.dkimStatus === 'FAILED' ? 'failed' : 'pending';
    return {
      domain: row.domain,
      method: 'ses_dkim',
      status,
      verifiedForSending: row.verifiedForSending,
      dkimStatus: row.dkimStatus,
      mailFromStatus: row.mailFromStatus,
      checkedAt: row.sesCheckedAt,
      error: row.sesError,
      records: this.records(row),
    };
  }

  private async rowFor(companyId: string, domain: string): Promise<DomainRow> {
    const row = await this.prisma.emailSenderDomain.findUnique({ where: { companyId_domain: { companyId, domain } } });
    if (!row?.sesIdentity) throw new NotFoundException('This domain is not connected for sending through SoftdigitIMS.');
    return row;
  }

  async status(user: RequestUser, rawDomain: string): Promise<OwnDomainSetup> {
    return this.describe(await this.rowFor(this.companyId(user), rawDomain.trim().toLowerCase()));
  }

  // ---- connecting ---------------------------------------------------------------------------------

  /**
   * Asks the provider for an identity for this domain and returns the records the owner must publish. The
   * claim on the domain is written first (the database allows one workspace per domain); if the provider
   * then refuses, the claim is given back, so a failed attempt never leaves a domain stuck to a workspace.
   */
  async connect(user: RequestUser, rawDomain: string): Promise<OwnDomainSetup> {
    this.assertEnabled();
    if (user.role !== RoleName.OWNER) throw new ForbiddenException('Only the workspace owner can connect a domain.');
    const companyId = this.companyId(user);
    const domain = this.cleanDomain(rawDomain);
    const { allowed } = await this.entitlement(companyId);
    if (!allowed) throw new ForbiddenException(`Sending from your own domain requires ${planNeededFor('workspace_mail')}. Upgrade from Settings → Upgrade.`);

    const existing = await this.prisma.emailSenderDomain.findUnique({ where: { companyId_domain: { companyId, domain } } });
    if (existing?.sesIdentity && existing.dkimTokens.length > 0) return this.describe(existing);

    const heldByOther = await this.system(() =>
      this.prisma.emailSenderDomain.findFirst({ where: { domain, sesIdentity: { not: null }, companyId: { not: companyId } }, select: { id: true } }),
    );
    if (heldByOther) throw new ConflictException('This domain is already connected to another workspace. If it is yours, contact support.');

    // Our own earlier attempt that claimed the domain and may have created the identity before it stopped.
    const retryOfOwnClaim = Boolean(existing?.sesIdentity && existing.dkimTokens.length === 0);
    const now = new Date();
    let row: DomainRow;
    try {
      row = existing
        ? await this.prisma.emailSenderDomain.update({
            where: { id: existing.id },
            data: { sesIdentity: domain, sesRequestedAt: now, sesError: null, verifiedForSending: false, dkimStatus: null },
          })
        : await this.prisma.emailSenderDomain.create({
            // The older columns describe the TXT-record check, which does not apply here; they stay filled for the table's sake.
            data: { companyId, domain, dkimSelector: 'ses', dkimHost: domain, dkimValue: 'managed-by-the-mail-provider', sesIdentity: domain, sesRequestedAt: now },
          });
    } catch (error) {
      if (isP2002(error)) throw new ConflictException('This domain is already connected to another workspace. If it is yours, contact support.');
      throw error;
    }

    const giveBack = async () => {
      // Back to what it was: a legacy row keeps its own record, a row made for this attempt goes.
      if (existing) {
        await this.prisma.emailSenderDomain.update({ where: { id: row.id }, data: { sesIdentity: existing.sesIdentity, sesRequestedAt: existing.sesRequestedAt, sesError: existing.sesError } });
      } else {
        await this.prisma.emailSenderDomain.delete({ where: { id: row.id } });
      }
    };

    let state: SesIdentityState;
    try {
      try {
        state = await this.ses.create(domain, this.env('SES_BUSINESS_CONFIGURATION_SET') || undefined);
      } catch (error) {
        if (!(error instanceof SesIdentityAlreadyExistsError) || !retryOfOwnClaim) throw error;
        // Only our own half-finished attempt, and only while the identity is still waiting for its records, is taken back.
        const found = await this.ses.get(domain);
        if (!found || found.verifiedForSending) throw error;
        state = found;
      }
    } catch (error) {
      await giveBack().catch((e: Error) => this.logger.warn(`Could not give back the claim on ${domain}: ${e.message}`));
      if (error instanceof SesIdentityAlreadyExistsError) {
        throw new ConflictException('Our mail provider already has this domain registered. Contact support to connect it.');
      }
      this.logger.warn(`Creating the provider identity for ${domain} failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Could not set up this domain with the mail provider. Try again in a few minutes.');
    }

    // Bounce handling on a subdomain of the workspace's domain lines SPF up with it; optional, so it never blocks.
    const mailFromDomain = `${MAIL_FROM_LABEL}.${domain}`;
    let mailFromStatus: string | null = null;
    try {
      await this.ses.setMailFrom(domain, mailFromDomain);
      mailFromStatus = state.mailFromStatus ?? 'PENDING';
    } catch (error) {
      this.logger.warn(`Could not set the MAIL FROM domain for ${domain}: ${(error as Error).message}`);
    }

    row = await this.prisma.emailSenderDomain.update({
      where: { id: row.id },
      data: {
        dkimTokens: state.dkimTokens,
        dkimHostedZone: state.dkimHostedZone,
        dkimStatus: state.dkimStatus ?? 'PENDING',
        mailFromDomain: mailFromStatus ? mailFromDomain : null,
        mailFromStatus,
        sesCheckedAt: now,
      },
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'SENDER_DOMAIN', entityId: row.id, newValues: { domain, method: 'ses_dkim' } });
    this.logger.log(`Own-domain sending requested for ${domain} by company ${companyId}`);
    return this.describe(row);
  }

  // ---- checking -----------------------------------------------------------------------------------

  /** Asks the provider where the domain stands now, and records it. Called from the page and from the check job. */
  async check(user: RequestUser, rawDomain: string): Promise<OwnDomainSetup> {
    this.assertEnabled();
    const row = await this.rowFor(this.companyId(user), rawDomain.trim().toLowerCase());
    return this.describe(await this.refresh(row));
  }

  /** One domain against the provider. Never throws for a provider hiccup: the state stays as it was and the next check tries again. */
  async refresh(row: DomainRow, now = new Date()): Promise<DomainRow> {
    let state: SesIdentityState | null;
    try {
      state = await this.ses.get(row.domain);
    } catch (error) {
      this.logger.warn(`Checking ${row.domain} with the mail provider failed: ${(error as Error).message}`);
      return row;
    }

    if (!state) {
      return this.settle(row, { dkimStatus: 'FAILED', verifiedForSending: false, sesError: 'The mail provider no longer has this domain. Connect it again.', sesCheckedAt: now });
    }
    const verified = state.verifiedForSending && state.dkimStatus === 'SUCCESS';
    const sinceRequest = row.sesRequestedAt ? now.getTime() - row.sesRequestedAt.getTime() : 0;
    const timedOut = !verified && state.dkimStatus !== 'SUCCESS' && sinceRequest > SES_VERIFY_WINDOW_MS;
    const failed = state.dkimStatus === 'FAILED' || timedOut;

    return this.settle(row, {
      dkimStatus: failed ? 'FAILED' : (state.dkimStatus ?? row.dkimStatus),
      dkimTokens: state.dkimTokens.length > 0 ? state.dkimTokens : row.dkimTokens,
      dkimHostedZone: state.dkimHostedZone ?? row.dkimHostedZone,
      mailFromStatus: state.mailFromStatus ?? row.mailFromStatus,
      verifiedForSending: verified,
      sesCheckedAt: now,
      sesError: verified
        ? null
        : failed
          ? 'The provider could not find the DKIM records. Check that all three CNAME records are published exactly as shown, then check again. If they are and it still fails, start again for fresh records.'
          : null,
    });
  }

  private async settle(row: DomainRow, data: Prisma.EmailSenderDomainUpdateInput): Promise<DomainRow> {
    const verified = data.verifiedForSending === true;
    const lostIt = data.verifiedForSending === false && row.verifiedForSending;
    // The older `status` and `verifiedAt` belong to the TXT-record check and are never written here: this kind of
    // domain is described by `verifiedForSending`, and a stale "verified" would outlive a lapse or a disconnect.
    const updated = await this.prisma.emailSenderDomain.update({ where: { id: row.id }, data });
    // An address on this domain with no mail server of its own has nothing else to prove: the domain is the proof.
    if (verified && !row.verifiedForSending) {
      await this.prisma.emailSenderIdentity.updateMany({
        where: { companyId: row.companyId, domainId: row.id, senderType: EmailSenderType.CUSTOM_DOMAIN, smtpHost: null },
        data: { status: EmailSenderStatus.VERIFIED, verifiedAt: new Date() },
      });
      this.logger.log(`Own-domain sending verified for ${row.domain} (company ${row.companyId})`);
    } else if (lostIt) {
      await this.prisma.emailSenderIdentity.updateMany({
        where: { companyId: row.companyId, domainId: row.id, senderType: EmailSenderType.CUSTOM_DOMAIN, smtpHost: null },
        data: { status: EmailSenderStatus.PENDING },
      });
      this.logger.warn(`Own-domain sending for ${row.domain} (company ${row.companyId}) is no longer verified`);
    }
    return updated;
  }

  /**
   * The scheduled check: every domain still waiting for its records, and every verified one once a day (a
   * domain whose DKIM records were removed stops sending). Looks across every workspace, so it runs with
   * system access. A domain not verified after 72 hours is marked failed and left alone until its owner checks it.
   */
  async checkPending(now = new Date()): Promise<{ checked: number; verified: number }> {
    if (!this.enabled()) return { checked: 0, verified: 0 };
    return this.system(async () => {
      const dayAgo = new Date(now.getTime() - DAY_MS);
      const rows = await this.prisma.emailSenderDomain.findMany({
        where: {
          sesIdentity: { not: null },
          OR: [
            { verifiedForSending: false, AND: [{ OR: [{ dkimStatus: null }, { dkimStatus: { not: 'FAILED' } }] }] },
            { verifiedForSending: true, OR: [{ sesCheckedAt: null }, { sesCheckedAt: { lt: dayAgo } }] },
          ],
        },
        orderBy: [{ sesCheckedAt: { sort: 'asc', nulls: 'first' } }],
        take: SENDER_DOMAIN_CHECK_BATCH,
      });
      let verified = 0;
      for (const row of rows) {
        const after = await this.refresh(row, now);
        if (after.verifiedForSending && !row.verifiedForSending) verified += 1;
      }
      return { checked: rows.length, verified };
    });
  }

  // ---- disconnecting -------------------------------------------------------------------------------

  async disconnect(user: RequestUser, rawDomain: string): Promise<{ disconnected: true }> {
    if (user.role !== RoleName.OWNER) throw new ForbiddenException('Only the workspace owner can disconnect a domain.');
    const companyId = this.companyId(user);
    const row = await this.rowFor(companyId, rawDomain.trim().toLowerCase());
    const others = await this.system(() =>
      this.prisma.emailSenderDomain.count({ where: { domain: row.domain, sesIdentity: { not: null }, id: { not: row.id } } }),
    );
    // The provider's identity is removed only when nothing else holds it, and never for a domain the platform sends from.
    if (others === 0 && !this.platformDomains().some((p) => domainsOverlap(row.domain, p))) {
      try {
        await this.ses.delete(row.domain);
      } catch (error) {
        this.logger.warn(`Removing the provider identity for ${row.domain} failed: ${(error as Error).message}`);
        throw new ServiceUnavailableException('Could not remove this domain from the mail provider. Try again in a few minutes.');
      }
    }
    await this.prisma.emailSenderDomain.update({
      where: { id: row.id },
      data: { sesIdentity: null, dkimTokens: [], dkimHostedZone: null, dkimStatus: null, mailFromDomain: null, mailFromStatus: null, verifiedForSending: false, sesRequestedAt: null, sesCheckedAt: null, sesError: null },
    });
    await this.prisma.emailSenderIdentity.updateMany({
      where: { companyId, domainId: row.id, senderType: EmailSenderType.CUSTOM_DOMAIN, smtpHost: null },
      data: { status: EmailSenderStatus.PENDING },
    });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'SENDER_DOMAIN', entityId: row.id, oldValues: { domain: row.domain, method: 'ses_dkim' } });
    return { disconnected: true };
  }

  /**
   * Starts a domain over: the provider's identity is removed and asked for again, which gives fresh records and a
   * fresh 72 hours. The provider documents no way to restart the check of an identity that has failed, so this is
   * the way back. The workspace keeps its claim on the domain throughout, so nobody else can take it in between.
   */
  async restart(user: RequestUser, rawDomain: string): Promise<OwnDomainSetup> {
    this.assertEnabled();
    if (user.role !== RoleName.OWNER) throw new ForbiddenException('Only the workspace owner can connect a domain.');
    const domain = rawDomain.trim().toLowerCase();
    const row = await this.rowFor(this.companyId(user), domain);
    try {
      await this.ses.delete(domain);
    } catch (error) {
      this.logger.warn(`Removing the provider identity for ${domain} to start again failed: ${(error as Error).message}`);
      throw new ServiceUnavailableException('Could not restart this domain with the mail provider. Try again in a few minutes.');
    }
    await this.prisma.emailSenderDomain.update({
      where: { id: row.id },
      data: { dkimTokens: [], dkimHostedZone: null, dkimStatus: null, mailFromStatus: null, verifiedForSending: false, sesCheckedAt: null, sesError: null },
    });
    // An own claim with no records yet is exactly what connect() carries on from.
    return this.connect(user, domain);
  }

  // ---- sending -------------------------------------------------------------------------------------

  /**
   * The workspace's own-domain sender, if it has one it may use now. Null: the workspace does not send this way
   * (switched off, nothing verified, or its plan no longer includes it), and the caller carries on with the next sender.
   * `blocked`: it would send this way but its mail is paused for bounces or spam complaints, which refuses
   * rather than falls back (a fallback would keep the damage going). Reads only `verifiedForSending`, never the older TXT status.
   */
  async resolve(companyId: string): Promise<OwnDomainLookup | null> {
    if (!this.enabled()) return null;
    const identities = await this.prisma.emailSenderIdentity.findMany({
      where: {
        companyId,
        senderType: EmailSenderType.CUSTOM_DOMAIN,
        domain: { is: { companyId, sesIdentity: { not: null }, verifiedForSending: true } },
      },
      include: { domain: true },
      orderBy: [{ isPrimary: 'desc' }, { createdAt: 'asc' }],
    });
    // The address must be on exactly the verified domain: a subdomain or a look-alike is not covered by it.
    const match = identities.find((i) => i.domain && parseEmailDomain(i.email) === i.domain.domain);
    if (!match) return null;

    const { allowed, dailyCap } = await this.entitlement(companyId);
    if (!allowed) return null;
    // One health record covers every way of sending through the platform's provider.
    const paused = await this.workspaceMail?.relayPauseReason(companyId);
    if (paused) {
      return { blockedKind: 'paused', blocked: 'Sending from your own domain through SoftdigitIMS is paused for your workspace because too many emails bounced or were marked as spam. Contact support.' };
    }
    return {
      sender: {
        mode: 'own_domain',
        senderId: match.id,
        companyId,
        fromEmail: match.email,
        fromName: match.displayName,
        replyTo: match.email,
        senderEmail: match.email,
        displayName: match.displayName,
        dailyCap,
      },
    };
  }
}
