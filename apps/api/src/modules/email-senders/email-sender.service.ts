import { createHash, randomInt } from 'crypto';
import { promises as dns } from 'dns';
import {
  BadRequestException,
  HttpException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  Optional,
  forwardRef,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmailSenderStatus, EmailSenderType, RoleName } from '@prisma/client';
import { MailService } from '../../common/mail/mail.service';
import { DEFAULT_PLATFORM_FROM, isMailboxAddress } from '../../common/mail/platform-sender';
import { assertPublicSmtpTarget } from '../../common/utils/public-host';
import {
  senderVerificationOtpHtml,
  senderVerificationOtpSubject,
  senderVerificationOtpText,
} from '../../common/mail/sender-verification-otp.template';
import {
  decryptSecretWithKeys,
  encryptSecret,
  getSmtpCredentialsKey,
  getSmtpCredentialsKeys,
} from '../../common/crypto/secret-cipher';
import type { RequestUser } from '../../common/types/request-user';
import { MailRefusedError } from '../../common/mail/mail-failure';
import { PrismaService } from '../../prisma/prisma.service';
import {
  isPublicEmailDomain,
  isTlsFromTheStart,
  NO_VERIFIED_SENDER_MESSAGE,
  normalizeSenderEmail,
  parseEmailDomain,
  SENDER_OTP_EXPIRY_MINUTES,
  SENDER_OTP_MAX_ATTEMPTS,
  type ResolvedBusinessSender,
  type ResolvedDomainSender,
  type ResolvedRelaySender,
  type ResolvedSmtpSender,
  type ResolvedTenantSender,
  type ResolvedWorkspaceAddressSender,
  type SenderSmtpConfig,
} from './email-sender.constants';
import { SenderDomainSesService } from './sender-domain-ses.service';
import { WorkspaceMailService } from './workspace-mail.service';
import { WorkspaceNoticesService, formatNoticeTime } from './workspace-notices.service';
import type {
  ConfigureSenderSmtpDto,
  CreateEmailSenderDto,
  UpdateEmailSenderDto,
} from './dto/email-sender.dto';
import { TenantContext } from '../../common/tenant/tenant-context';
import { memberOf } from '../../common/auth/company-members';
import { senderTestEmail } from '../../common/mail/transactional-email.templates';

/** What a person is told when the test of their mail server fails: that it did not answer, that it is slow, or what it said. */
function smtpTestFailure(error: unknown, host: string): HttpException {
  if (error instanceof HttpException) return error;
  const { code, timeoutType, message } = error as Error & { code?: string; timeoutType?: string };
  if (code === 'EABORT' || timeoutType === 'SOCKET_TIMEOUT') return new BadRequestException(`${host} answered, but then took too long. Try again later.`);
  if (code === 'ETIMEDOUT') return new BadRequestException(`${host} did not answer in time. Check the host and the port (usually 587).`);
  return new BadRequestException(`The test email could not be sent: ${message.replace(/\s+/g, ' ').slice(0, 300)}`);
}

@Injectable()
export class EmailSenderService implements OnApplicationBootstrap {
  private readonly logger = new Logger(EmailSenderService.name);

  constructor(
    private readonly prisma: PrismaService,
    @Inject(forwardRef(() => MailService))
    private readonly mail: MailService,
    private readonly config: ConfigService,
    // Named explicitly: a `Service | null` parameter has no injectable type of its own.
    // By forwardRef: this file, workspace-mail.service, workspace-notices.service and mail.service import each
    // other in a ring, so whichever is imported first is still loading when the others' decorators run. A plain
    // @Inject(Class) then records `undefined`, and @Optional() turns that into null without an error: the
    // workspace's Softdigit address silently stops sending. forwardRef reads the class when it is injected.
    @Optional() @Inject(forwardRef(() => WorkspaceMailService)) private readonly workspaceMail: WorkspaceMailService | null = null,
    @Optional() @Inject(forwardRef(() => WorkspaceNoticesService)) private readonly workspaceNotices: WorkspaceNoticesService | null = null,
    @Optional() @Inject(forwardRef(() => SenderDomainSesService)) private readonly ownDomain: SenderDomainSesService | null = null,
  ) {}

  onApplicationBootstrap() {
    if (process.env.NODE_ENV === 'test') return;
    // Startup work across every tenant: system access is explicit (#239).
    void TenantContext.runWithSystemAccess(() => this.reencryptLegacySmtpPasswords()).catch((err) =>
      this.logger.warn(`SMTP password re-encryption skipped: ${(err as Error).message}`),
    );
  }

  /**
   * Re-encrypts stored SMTP passwords that still use an older key (the JWT or
   * APP secret fallback, or SMTP_CREDENTIALS_KEY_PREVIOUS) with the current
   * key, so the old key can be retired.
   */
  async reencryptLegacySmtpPasswords(): Promise<number> {
    const keys = getSmtpCredentialsKeys();
    if (keys.length < 2) return 0;
    const senders = await this.prisma.emailSenderIdentity.findMany({
      where: { smtpPasswordEnc: { not: null } },
      select: { id: true, smtpPasswordEnc: true },
    });
    let migrated = 0;
    for (const sender of senders) {
      let result: { plaintext: string; keyIndex: number };
      try {
        result = decryptSecretWithKeys(sender.smtpPasswordEnc!, keys);
      } catch {
        this.logger.warn(`SMTP password for sender ${sender.id} cannot be decrypted with any configured key`);
        continue;
      }
      if (result.keyIndex === 0) continue;
      await this.prisma.emailSenderIdentity.updateMany({
        where: { id: sender.id, smtpPasswordEnc: sender.smtpPasswordEnc },
        data: { smtpPasswordEnc: encryptSecret(result.plaintext, keys[0]) },
      });
      migrated++;
    }
    if (migrated > 0) this.logger.log(`Re-encrypted ${migrated} SMTP password(s) with the current key`);
    return migrated;
  }

  private companyId(user: RequestUser): string {
    if (!user.companyId) {
      throw new BadRequestException('Company context is required');
    }
    return user.companyId;
  }

  private hashOtp(code: string): string {
    return createHash('sha256').update(code).digest('hex');
  }

  /** The address platform mail comes from, as MailService picks it: never an access-key login. */
  private platformFromEmail(): string {
    const read = (key: string) => String(this.config.get<string>(key) ?? process.env[key] ?? '').trim();
    const login = read('SMTP_USER');
    return read('MAIL_FROM') || (isMailboxAddress(login) ? login : '') || DEFAULT_PLATFORM_FROM;
  }

  private buildDkimRecord(companyCode: string, domain: string) {
    const selector = `retailims-${companyCode.toLowerCase().replace(/[^a-z0-9]/g, '')}`.slice(0, 40);
    const token = createHash('sha256')
      .update(`${companyCode}:${domain}:retailims-sender-v1`)
      .digest('hex')
      .slice(0, 32);
    return {
      dkimSelector: selector,
      dkimHost: `${selector}._domainkey.${domain}`,
      dkimValue: `retailims-verification=${token}`,
    };
  }

  async ensureDefaultSender(companyId: string) {
    const count = await this.prisma.emailSenderIdentity.count({ where: { companyId } });
    if (count > 0) return;

    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { companyCode: true, companyName: true },
    });
    if (!company) return;

    const admin = await this.prisma.user.findFirst({
      where: {
        isActive: true,
        ...memberOf(companyId, { roles: [RoleName.OWNER, RoleName.ADMIN] }),
      },
      select: { email: true, name: true },
      orderBy: { createdAt: 'asc' },
    });

    const email = normalizeSenderEmail(admin?.email ?? 'office@softdigitconsulting.com');
    const domain = parseEmailDomain(email);
    const senderType = isPublicEmailDomain(domain) ? EmailSenderType.PUBLIC_DOMAIN : EmailSenderType.CUSTOM_DOMAIN;

    let domainId: string | undefined;
    if (senderType === EmailSenderType.CUSTOM_DOMAIN && domain) {
      const dkim = this.buildDkimRecord(company.companyCode, domain);
      const row = await this.prisma.emailSenderDomain.upsert({
        where: { companyId_domain: { companyId, domain } },
        update: {},
        create: { companyId, domain, ...dkim },
      });
      domainId = row.id;
    }

    await this.prisma.emailSenderIdentity.create({
      data: {
        companyId,
        domainId,
        displayName: admin?.name ?? company.companyName,
        email,
        senderType,
        isPrimary: true,
        status: EmailSenderStatus.PENDING,
      },
    });
  }

  async listSenders(user: RequestUser) {
    const companyId = this.companyId(user);
    await this.ensureDefaultSender(companyId);

    const [company, domains, senders] = await Promise.all([
      this.prisma.company.findUnique({
        where: { id: companyId },
        select: { companyName: true, companyCode: true },
      }),
      this.prisma.emailSenderDomain.findMany({
        where: { companyId },
        orderBy: { domain: 'asc' },
      }),
      this.prisma.emailSenderIdentity.findMany({
        where: { companyId },
        orderBy: [{ isPrimary: 'desc' }, { email: 'asc' }],
      }),
    ]);

    const platformFrom = this.platformFromEmail();
    const replyTo =
      this.config.get<string>('MAIL_REPLY_TO') ?? process.env.MAIL_REPLY_TO ?? platformFrom;
    const bcc = this.config.get<string>('MAIL_BCC') ?? process.env.MAIL_BCC ?? '';

    // Single pass: partition by type, group custom-domain senders by domainId,
    // and capture the primary id — avoids 3 separate O(n) scans.
    const sendersByDomainId = new Map<string, typeof senders>();
    const publicDomainSenders: typeof senders = [];
    let primarySenderId: string | null = null;

    for (const s of senders) {
      if (s.isPrimary) primarySenderId = s.id;
      if (s.senderType === EmailSenderType.CUSTOM_DOMAIN && s.domainId) {
        const bucket = sendersByDomainId.get(s.domainId);
        if (bucket) bucket.push(s);
        else sendersByDomainId.set(s.domainId, [s]);
      } else if (s.senderType === EmailSenderType.PUBLIC_DOMAIN) {
        publicDomainSenders.push(s);
      }
    }

    return {
      platform: {
        configured: this.mail.isConfigured(),
        from: platformFrom,
        replyTo,
        bcc,
        guidance:
          'Platform emails (signup, password reset) use this mailbox. Business emails send from your verified primary sender via its own SMTP settings.',
      },
      companyName: company?.companyName ?? 'Company',
      ownDomainSending: {
        ...((await this.ownDomain?.availability(companyId)) ?? { enabled: false, allowed: false }),
        canConnect: user.role === RoleName.OWNER,
      },
      customDomains: domains.map((domain) => {
        // A domain connected through the mail provider is described by its DKIM records; the others by the older TXT record.
        const providerManaged = Boolean(domain.sesIdentity);
        return {
          id: domain.id,
          domain: domain.domain,
          method: providerManaged ? ('ses_dkim' as const) : ('txt_token' as const),
          // A provider-managed domain is as verified as the provider says; the TXT-check column describes the older flow only.
          status: providerManaged
            ? domain.verifiedForSending
              ? EmailSenderStatus.VERIFIED
              : domain.dkimStatus === 'FAILED'
                ? EmailSenderStatus.FAILED
                : EmailSenderStatus.PENDING
            : domain.status,
          verifiedAt: providerManaged ? (domain.verifiedForSending ? domain.sesCheckedAt : null) : domain.verifiedAt,
          dkimHost: domain.dkimHost,
          dkimValue: domain.dkimValue,
          ownDomain: providerManaged && this.ownDomain ? this.ownDomain.describe(domain) : null,
          senders: (sendersByDomainId.get(domain.id) ?? []).map((sender) => this.toSenderDto(sender, providerManaged && domain.verifiedForSending)),
        };
      }),
      publicSenders: publicDomainSenders.map((sender) => this.toSenderDto(sender)),
      primarySenderId,
    };
  }

  private toSenderDto(sender: {
    id: string;
    displayName: string;
    email: string;
    senderType: EmailSenderType;
    isPrimary: boolean;
    status: EmailSenderStatus;
    verifiedAt: Date | null;
    domainId: string | null;
    smtpHost?: string | null;
    smtpLastVerifiedAt?: Date | null;
  }, providerManaged = false) {
    const smtpConfigured = Boolean(sender.smtpHost && sender.smtpLastVerifiedAt);
    return {
      id: sender.id,
      displayName: sender.displayName,
      email: sender.email,
      senderType: sender.senderType,
      isPrimary: sender.isPrimary,
      status: sender.status,
      verifiedAt: sender.verifiedAt,
      domainId: sender.domainId,
      smtpConfigured,
      smtpLastVerifiedAt: sender.smtpLastVerifiedAt ?? null,
      smtpRequired: sender.status === EmailSenderStatus.VERIFIED && !smtpConfigured && !providerManaged,
      sendsThroughSoftdigit: providerManaged && !smtpConfigured,
      isPublicDomain: isPublicEmailDomain(parseEmailDomain(sender.email)),
    };
  }

  private decryptSmtpPassword(encrypted: string | null | undefined): string | null {
    if (!encrypted) return null;
    try {
      return decryptSecretWithKeys(encrypted, getSmtpCredentialsKeys()).plaintext;
    } catch {
      return null;
    }
  }

  private buildSmtpConfig(sender: {
    smtpHost: string | null;
    smtpPort: number | null;
    smtpUser: string | null;
    smtpPasswordEnc: string | null;
  }): SenderSmtpConfig | null {
    const password = this.decryptSmtpPassword(sender.smtpPasswordEnc);
    if (!sender.smtpHost || !sender.smtpPort || !sender.smtpUser || !password) return null;
    return {
      host: sender.smtpHost,
      port: sender.smtpPort,
      secure: isTlsFromTheStart(sender.smtpPort),
      user: sender.smtpUser,
      password,
    };
  }

  private assertSenderSmtpReady(sender: {
    status: EmailSenderStatus;
    smtpHost: string | null;
    smtpPort: number | null;
    smtpUser: string | null;
    smtpPasswordEnc: string | null;
    smtpLastVerifiedAt: Date | null;
  }) {
    if (sender.status !== EmailSenderStatus.VERIFIED) {
      throw new BadRequestException('Verify this sender before configuring SMTP.');
    }
    if (!this.buildSmtpConfig(sender) || !sender.smtpLastVerifiedAt) {
      throw new BadRequestException(
        'Configure and test SMTP for this sender in Settings > Email Notifications > Sender Email.',
      );
    }
  }

  async createSender(user: RequestUser, dto: CreateEmailSenderDto) {
    const companyId = this.companyId(user);
    const email = normalizeSenderEmail(dto.email);
    const domain = parseEmailDomain(email);
    if (!domain) throw new BadRequestException('Invalid email address');

    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { companyCode: true },
    });

    const senderType = isPublicEmailDomain(domain)
      ? EmailSenderType.PUBLIC_DOMAIN
      : EmailSenderType.CUSTOM_DOMAIN;

    const existing = await this.prisma.emailSenderIdentity.findUnique({
      where: { companyId_email: { companyId, email } },
    });
    if (existing) throw new BadRequestException('Sender email already exists');

    let domainId: string | null = null;
    // An address on a domain the mail provider already verified for this workspace needs nothing more.
    let providerVerified = false;
    if (senderType === EmailSenderType.CUSTOM_DOMAIN) {
      const dkim = this.buildDkimRecord(company.companyCode, domain);
      const domainRow = await this.prisma.emailSenderDomain.upsert({
        where: { companyId_domain: { companyId, domain } },
        update: {},
        create: { companyId, domain, ...dkim },
      });
      domainId = domainRow.id;
      providerVerified = Boolean(domainRow.sesIdentity && domainRow.verifiedForSending);
    }

    const hasPrimary = await this.prisma.emailSenderIdentity.count({
      where: { companyId, isPrimary: true },
    });

    const sender = await this.prisma.emailSenderIdentity.create({
      data: {
        companyId,
        domainId,
        displayName: dto.displayName.trim(),
        email,
        senderType,
        // Never the primary: the primary sends over its own mail server, which this kind of address does not have.
        isPrimary: hasPrimary === 0 && !providerVerified,
        status: providerVerified ? EmailSenderStatus.VERIFIED : EmailSenderStatus.PENDING,
        verifiedAt: providerVerified ? new Date() : null,
      },
    });

    return this.toSenderDto(sender, providerVerified);
  }

  async updateSender(user: RequestUser, senderId: string, dto: UpdateEmailSenderDto) {
    const companyId = this.companyId(user);
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: { id: senderId, companyId },
    });
    if (!sender) throw new NotFoundException('Sender not found');

    if (dto.isPrimary) {
      this.assertSenderSmtpReady(sender);
    }

    return this.prisma.$transaction(async (tx) => {
      if (dto.isPrimary) {
        await tx.emailSenderIdentity.updateMany({
          where: { companyId, isPrimary: true },
          data: { isPrimary: false },
        });
      }

      const updated = await tx.emailSenderIdentity.update({
        where: { id: senderId },
        data: {
          displayName: dto.displayName?.trim(),
          isPrimary: dto.isPrimary ?? undefined,
        },
      });
      return this.toSenderDto(updated);
    });
  }

  async deleteSender(user: RequestUser, senderId: string) {
    const companyId = this.companyId(user);
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: { id: senderId, companyId },
    });
    if (!sender) throw new NotFoundException('Sender not found');

    const verifiedCount = await this.prisma.emailSenderIdentity.count({
      where: { companyId, status: EmailSenderStatus.VERIFIED },
    });
    if (sender.status === EmailSenderStatus.VERIFIED && verifiedCount <= 1) {
      throw new BadRequestException('Cannot delete the only verified sender');
    }

    await this.prisma.emailSenderIdentity.delete({ where: { id: senderId } });

    if (sender.isPrimary) {
      // Only a verified sender can send; promote the oldest verified one.
      const next = await this.prisma.emailSenderIdentity.findFirst({
        where: { companyId, status: EmailSenderStatus.VERIFIED },
        orderBy: { createdAt: 'asc' },
      });
      if (next) {
        await this.prisma.emailSenderIdentity.update({
          where: { id: next.id },
          data: { isPrimary: true },
        });
      }
    }

    return { deleted: true };
  }

  async getDomainDkim(user: RequestUser, domainName: string) {
    const companyId = this.companyId(user);
    const domain = domainName.toLowerCase().trim();
    const company = await this.prisma.company.findUniqueOrThrow({
      where: { id: companyId },
      select: { companyCode: true },
    });

    const dkim = this.buildDkimRecord(company.companyCode, domain);
    this.refuseIfProviderManaged(await this.prisma.emailSenderDomain.findUnique({ where: { companyId_domain: { companyId, domain } } }));
    const row = await this.prisma.emailSenderDomain.upsert({
      where: { companyId_domain: { companyId, domain } },
      update: dkim,
      create: { companyId, domain, ...dkim },
    });

    return {
      domain: row.domain,
      status: row.status,
      dkimHost: row.dkimHost,
      dkimValue: row.dkimValue,
      guidance:
        'Add this TXT record at your DNS provider, then click Validate. DNS changes can take up to 24 hours to propagate.',
    };
  }

  /** A domain connected through the mail provider is checked there, not by the older TXT record. */
  private refuseIfProviderManaged(row: { sesIdentity: string | null } | null) {
    if (row?.sesIdentity) {
      throw new BadRequestException('This domain is verified through SoftdigitIMS with DKIM records. Use "Check now" in its sending setup.');
    }
  }

  private async txtRecordsMatch(host: string, expectedValue: string): Promise<boolean> {
    try {
      const records = await dns.resolveTxt(host);
      const flat = records.map((chunks) => chunks.join('')).map((v) => v.trim());
      return flat.some((value) => value === expectedValue || value.includes(expectedValue));
    } catch {
      return false;
    }
  }

  async validateDomain(user: RequestUser, domainName: string) {
    const companyId = this.companyId(user);
    const domain = domainName.toLowerCase().trim();
    const row = await this.prisma.emailSenderDomain.findUnique({
      where: { companyId_domain: { companyId, domain } },
    });
    if (!row) throw new NotFoundException('Domain not found');

    this.refuseIfProviderManaged(row);
    const matched = await this.txtRecordsMatch(row.dkimHost, row.dkimValue);
    const now = new Date();

    if (!matched) {
      await this.prisma.emailSenderDomain.update({
        where: { id: row.id },
        data: { status: EmailSenderStatus.FAILED, lastCheckedAt: now },
      });
      throw new BadRequestException(
        'DNS TXT record not found yet. Add the record at your DNS provider and try again after propagation.',
      );
    }

    await this.prisma.$transaction([
      this.prisma.emailSenderDomain.update({
        where: { id: row.id },
        data: { status: EmailSenderStatus.VERIFIED, verifiedAt: now, lastCheckedAt: now },
      }),
      this.prisma.emailSenderIdentity.updateMany({
        where: { companyId, domainId: row.id, senderType: EmailSenderType.CUSTOM_DOMAIN },
        data: { status: EmailSenderStatus.VERIFIED, verifiedAt: now },
      }),
    ]);

    return { domain, status: EmailSenderStatus.VERIFIED, verifiedAt: now };
  }

  async sendVerificationOtp(user: RequestUser, senderId: string) {
    const companyId = this.companyId(user);
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: { id: senderId, companyId },
      include: { company: { select: { companyName: true } } },
    });
    if (!sender) throw new NotFoundException('Sender not found');
    if (sender.senderType !== EmailSenderType.PUBLIC_DOMAIN) {
      throw new BadRequestException('OTP verification applies only to public-domain senders');
    }
    if (!this.mail.isConfigured()) {
      throw new BadRequestException('Platform SMTP is not configured for verification emails.');
    }

    // Resend cooldown and hourly cap: each code resets the attempt budget.
    const recent = await this.prisma.emailSenderVerification.findMany({
      where: { senderId: sender.id, createdAt: { gt: new Date(Date.now() - 60 * 60 * 1000) } },
      orderBy: { createdAt: 'desc' },
      select: { createdAt: true },
    });
    if (recent[0] && Date.now() - recent[0].createdAt.getTime() < 60 * 1000) {
      throw new BadRequestException('Please wait a minute before requesting another code.');
    }
    if (recent.length >= 5) {
      throw new BadRequestException('Too many verification emails. Try again in an hour.');
    }

    const otpCode = String(randomInt(100000, 999999));
    const expiresAt = new Date(Date.now() + SENDER_OTP_EXPIRY_MINUTES * 60 * 1000);

    await this.prisma.emailSenderVerification.create({
      data: {
        senderId: sender.id,
        otpHash: this.hashOtp(otpCode),
        expiresAt,
      },
    });

    await this.mail.sendPlatformMail({ template: 'sender_verification_code', sensitive: true,
      to: sender.email,
      subject: senderVerificationOtpSubject(sender.company.companyName),
      text: senderVerificationOtpText({
        displayName: sender.displayName,
        email: sender.email,
        otpCode,
        expiresMinutes: SENDER_OTP_EXPIRY_MINUTES,
        companyName: sender.company.companyName,
      }),
      html: senderVerificationOtpHtml({
        displayName: sender.displayName,
        email: sender.email,
        otpCode,
        expiresMinutes: SENDER_OTP_EXPIRY_MINUTES,
        companyName: sender.company.companyName,
      }),
    });

    return { sent: true, expiresAt };
  }

  async verifySenderOtp(user: RequestUser, senderId: string, otpCode: string) {
    const companyId = this.companyId(user);
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: { id: senderId, companyId },
    });
    if (!sender) throw new NotFoundException('Sender not found');
    if (sender.senderType !== EmailSenderType.PUBLIC_DOMAIN) {
      throw new BadRequestException('OTP verification applies only to public-domain senders');
    }

    const verification = await this.prisma.emailSenderVerification.findFirst({
      where: {
        senderId,
        consumedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    if (!verification) throw new BadRequestException('Verification code expired. Resend email and try again.');
    // Take an attempt atomically before comparing, so parallel guesses can't
    // all pass the limit check.
    const { count: claimed } = await this.prisma.emailSenderVerification.updateMany({
      where: { id: verification.id, attemptCount: { lt: SENDER_OTP_MAX_ATTEMPTS } },
      data: { attemptCount: { increment: 1 } },
    });
    if (claimed === 0) {
      throw new BadRequestException('Too many attempts. Resend verification email.');
    }

    const valid = verification.otpHash === this.hashOtp(otpCode);
    if (!valid) {
      throw new BadRequestException('Invalid verification code');
    }

    const now = new Date();
    await this.prisma.$transaction([
      this.prisma.emailSenderVerification.update({
        where: { id: verification.id },
        data: { consumedAt: now },
      }),
      this.prisma.emailSenderIdentity.update({
        where: { id: senderId },
        data: { status: EmailSenderStatus.VERIFIED, verifiedAt: now },
      }),
    ]);

    return this.toSenderDto({
      ...sender,
      status: EmailSenderStatus.VERIFIED,
      verifiedAt: now,
    });
  }

  async configureSenderSmtp(user: RequestUser, senderId: string, dto: ConfigureSenderSmtpDto) {
    const companyId = this.companyId(user);
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: { id: senderId, companyId },
    });
    if (!sender) throw new NotFoundException('Sender not found');
    if (sender.status !== EmailSenderStatus.VERIFIED) {
      throw new BadRequestException('Verify this sender before configuring SMTP.');
    }
    await assertPublicSmtpTarget(dto.host.trim(), dto.port);

    const now = new Date();
    const encrypted = encryptSecret(dto.password, getSmtpCredentialsKey());
    const updated = await this.prisma.emailSenderIdentity.update({
      where: { id: senderId },
      data: {
        smtpHost: dto.host.trim(),
        smtpPort: dto.port,
        smtpSecure: isTlsFromTheStart(dto.port),
        smtpUser: dto.user.trim(),
        smtpPasswordEnc: encrypted,
        smtpConfiguredAt: now,
      },
    });

    // Email plan slice 6: changing where a sender's mail goes is worth telling every owner and admin.
    const notices = this.workspaceNotices;
    if (notices) {
      void this.personName(user).then((changedBy) =>
        notices.notify(companyId, {
          type: 'smtp_sender_changed',
          senderEmail: sender.email,
          host: dto.host.trim(),
          changedBy,
          at: formatNoticeTime(now),
        }),
      );
    }

    return this.toSenderDto(updated);
  }

  private async personName(user: RequestUser): Promise<string> {
    const row = await this.prisma.user
      .findUnique({ where: { id: user.id }, select: { name: true } })
      .catch(() => null);
    return row?.name?.trim() ? `${row.name.trim()} (${user.email})` : user.email;
  }

  async testSenderSmtp(user: RequestUser, senderId: string, dto?: ConfigureSenderSmtpDto) {
    const companyId = this.companyId(user);
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: { id: senderId, companyId },
    });
    if (!sender) throw new NotFoundException('Sender not found');
    if (sender.status !== EmailSenderStatus.VERIFIED) {
      throw new BadRequestException('Verify this sender before testing SMTP.');
    }

    let smtp: SenderSmtpConfig;
    if (dto) {
      smtp = {
        host: dto.host.trim(),
        port: dto.port,
        secure: isTlsFromTheStart(dto.port),
        user: dto.user.trim(),
        password: dto.password,
      };
    } else {
      const built = this.buildSmtpConfig(sender);
      if (!built) {
        throw new BadRequestException('Save SMTP settings before running a test.');
      }
      smtp = built;
    }
    await assertPublicSmtpTarget(smtp.host, smtp.port);

    try {
      await this.mail.sendViaSmtp(smtp, {
        to: sender.email,
        ...senderTestEmail({ senderEmail: sender.email, sentAt: new Date().toISOString(), companyName: sender.displayName }),
        fromName: sender.displayName,
        fromEmail: sender.email,
      });
    } catch (err) {
      throw smtpTestFailure(err, smtp.host);
    }

    const now = new Date();
    if (dto) {
      const encrypted = encryptSecret(dto.password, getSmtpCredentialsKey());
      await this.prisma.emailSenderIdentity.update({
        where: { id: senderId },
        data: {
          smtpHost: dto.host.trim(),
          smtpPort: dto.port,
          smtpSecure: isTlsFromTheStart(dto.port),
          smtpUser: dto.user.trim(),
          smtpPasswordEnc: encrypted,
          smtpConfiguredAt: now,
          smtpLastVerifiedAt: now,
        },
      });
    } else {
      await this.prisma.emailSenderIdentity.update({
        where: { id: senderId },
        data: { smtpLastVerifiedAt: now },
      });
    }

    return { ok: true, testedAt: now, to: sender.email };
  }

  /**
   * How the workspace sends: from its Softdigit address when it has one switched on, otherwise
   * from its own verified mail server. An address that may not send right now (paused, or the
   * plan no longer includes it) falls back to the workspace's own server when one is ready.
   */
  async resolveTenantSender(companyId: string): Promise<ResolvedTenantSender> {
    const domain = await this.ownDomain?.resolve(companyId);
    if (domain?.sender) return domain.sender;
    if (domain?.blockedKind === 'paused') throw new MailRefusedError('PAUSED', domain.blocked ?? 'Sending is paused.');
    const workspace = (await this.workspaceMail?.resolveSender(companyId)) ?? null;
    if (workspace?.sender) return workspace.sender;
    try {
      return await this.resolveSmtpSender(companyId);
    } catch (err) {
      if (workspace?.blocked && err instanceof BadRequestException) throw new BadRequestException(workspace.blocked);
      throw err;
    }
  }

  /**
   * Who a business document goes out as: the workspace's Softdigit address, else its own verified
   * mail server, else the platform address ("<Business> via SoftdigitIMS"), so documents send
   * before anything is set up. A workspace that has a verified mail server of its own never falls
   * back: a server that is set up but not working reports its own error (or the reason its Softdigit
   * address cannot send), so a broken sender is not hidden behind another address. Without a server
   * of its own, an address paused for bounces or complaints refuses (falling back would keep the
   * damage going), while one blocked only by the plan uses the platform address.
   */
  async resolveBusinessSender(companyId: string): Promise<ResolvedBusinessSender> {
    // A domain the provider has verified for this workspace goes first; a paused one refuses (never a fallback).
    const domain = await this.ownDomain?.resolve(companyId);
    if (domain?.sender) return domain.sender;
    if (domain?.blockedKind === 'paused') throw new MailRefusedError('PAUSED', domain.blocked ?? 'Sending is paused.');
    const workspace = (await this.workspaceMail?.resolveSender(companyId)) ?? null;
    if (workspace?.sender) return workspace.sender;
    if (await this.hasVerifiedPrimarySender(companyId)) {
      try {
        return await this.resolveSmtpSender(companyId);
      } catch (err) {
        if (workspace?.blocked && err instanceof BadRequestException) throw new BadRequestException(workspace.blocked);
        throw err;
      }
    }
    if (workspace?.blockedKind === 'paused') throw new MailRefusedError('PAUSED', workspace.blocked);
    if (!this.workspaceMail) throw new MailRefusedError('NO_SENDER', NO_VERIFIED_SENDER_MESSAGE);
    const relay = await this.workspaceMail.resolveRelay(companyId);
    if (relay.sender) return relay.sender;
    throw new MailRefusedError(relay.blockedKind === 'paused' ? 'PAUSED' : 'NO_SENDER', relay.blocked);
  }

  /** Counts a relay send against the workspace's daily cap (and the platform's); refuses when it would pass. */
  async reserveRelay(sender: ResolvedRelaySender, recipients: number): Promise<void> {
    await this.workspaceMail?.reserveRelay(sender, recipients);
  }

  async releaseRelay(sender: ResolvedRelaySender, recipients: number): Promise<void> {
    await this.workspaceMail?.releaseRelay(sender, recipients);
  }

  /** The workspace's Softdigit address as a sender, or null when it does not send from one. Throws when it may not send now. */
  async resolveWorkspaceSender(companyId: string): Promise<ResolvedWorkspaceAddressSender | null> {
    const workspace = (await this.workspaceMail?.resolveSender(companyId)) ?? null;
    if (!workspace) return null;
    if (workspace.blocked) throw new BadRequestException(workspace.blocked);
    return workspace.sender ?? null;
  }

  /** Counts a send against the workspace address's daily cap; refuses when it would pass it. */
  async reserveWorkspaceMail(sender: ResolvedWorkspaceAddressSender | ResolvedDomainSender, recipients: number): Promise<void> {
    await this.workspaceMail?.reserve(sender, recipients);
  }

  async releaseWorkspaceMail(sender: ResolvedWorkspaceAddressSender | ResolvedDomainSender, recipients: number): Promise<void> {
    await this.workspaceMail?.release(sender, recipients);
  }

  private async resolveSmtpSender(companyId: string): Promise<ResolvedSmtpSender> {
    const sender = await this.prisma.emailSenderIdentity.findFirst({
      where: {
        companyId,
        isPrimary: true,
        status: EmailSenderStatus.VERIFIED,
      },
    });
    if (!sender) {
      throw new BadRequestException(
        'Configure and verify a sender email in Settings > Customization > Email Notifications.',
      );
    }

    this.assertSenderSmtpReady(sender);
    const smtp = this.buildSmtpConfig(sender);
    if (!smtp) {
      throw new BadRequestException(
        'Configure and test SMTP for your primary sender in Settings > Email Notifications.',
      );
    }

    return {
      senderId: sender.id,
      fromEmail: sender.email,
      fromName: sender.displayName,
      replyTo: sender.email,
      mode: 'tenant_smtp',
      senderEmail: sender.email,
      displayName: sender.displayName,
      smtp,
    };
  }

  /**
   * A verified primary sender with a mail server of its own. An address that is verified only because the
   * mail provider verified its domain (own-domain sending) has no mail server, so it never counts here:
   * when that way of sending is not available, the workspace falls back to the platform address instead of
   * failing for want of an SMTP setup it never made.
   */
  async hasVerifiedPrimarySender(companyId: string): Promise<boolean> {
    const count = await this.prisma.emailSenderIdentity.count({
      where: {
        companyId,
        isPrimary: true,
        status: EmailSenderStatus.VERIFIED,
        NOT: { smtpHost: null, domain: { is: { sesIdentity: { not: null } } } },
      },
    });
    return count > 0;
  }
}
