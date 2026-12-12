import {
  BadGatewayException,
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, ChannelAccountStatus, ChatChannel } from '@prisma/client';
import { randomInt } from 'crypto';
import { decryptSecretWithKeys, encryptSecret, getSmtpCredentialsKey, getSmtpCredentialsKeys } from '../../common/crypto/secret-cipher';
import { isSubscriptionEntitled, planAllowsFeature, planNeededFor, WHATSAPP_DOCUMENTS_FEATURE } from '../../common/plans/plan-config';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import type { ConnectWhatsAppBusinessDto, UpdateWhatsAppDocumentsDto } from './dto/whatsapp-business.dto';
import { MetaGraphClient, MetaGraphError } from './meta-graph.client';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';
import {
  isWhatsAppDocumentKind,
  WHATSAPP_DOCUMENT_KIND_KEYS,
  WHATSAPP_DOCUMENT_KINDS,
  type WhatsAppDocumentKind,
} from './whatsapp-business.constants';

type ConnectionRow = {
  id: string;
  businessAccountId: string | null;
  phoneNumberId: string;
  displayPhone: string | null;
  verifiedName: string | null;
  onboardingMode: string | null;
  status: ChannelAccountStatus;
  lastError: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/** A workspace's own number as the settings card shows it. Never includes the token or PIN. */
export type WhatsAppConnectionDto = {
  id: string;
  wabaId: string | null;
  phoneNumberId: string;
  displayPhone: string | null;
  verifiedName: string | null;
  mode: string | null;
  lastError: string | null;
  connectedAt: Date;
};

/** A business account's sending credentials, for the sender (slice 2). */
export type WhatsAppBusinessCredentials = { companyId: string; wabaId: string | null; phoneNumberId: string; accessToken: string };

/**
 * A workspace's own WhatsApp Business number (connected through Meta Embedded Signup) and the
 * customer documents it sends. Meta bills the WhatsApp account of the number that sends, so
 * the platform only checks the plan, never a count.
 *
 * A workspace with no number of its own sends from the default sender, when one is set
 * (WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID): a number one workspace connected, whose token
 * then sends for the others. Its owner cannot disconnect or replace it while it is the default.
 *
 * The browser never sees a token: it sends the one-time code from Meta's popup, the server
 * exchanges it, checks with Meta that the token really manages the business account and
 * number the browser named, and stores the token encrypted.
 */
@Injectable()
export class WhatsAppBusinessService {
  private readonly logger = new Logger(WhatsAppBusinessService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
    private readonly templates: WhatsAppTemplatesService,
    private readonly config: ConfigService,
  ) {}

  private defaultSenderId(): string {
    return String(this.config.get<string>('WHATSAPP_DEFAULT_SENDER_PHONE_NUMBER_ID') ?? '').trim();
  }

  /** Whether this is the number that also sends for workspaces with none of their own. */
  isDefaultSender(phoneNumberId: string): boolean {
    return Boolean(phoneNumberId) && phoneNumberId === this.defaultSenderId();
  }

  /** The default sender's row, held by the workspace that connected it; null when unset or not connected. */
  private async defaultSender() {
    const phoneNumberId = this.defaultSenderId();
    if (!phoneNumberId) return null;
    const row = await TenantContext.runWithSystemAccess(() =>
      this.prisma.channelAccount.findUnique({
        where: { channel_phoneNumberId: { channel: ChatChannel.WHATSAPP, phoneNumberId } },
      }),
    );
    return row?.companyId && row.status === ChannelAccountStatus.ACTIVE && row.accessToken ? row : null;
  }

  /** The default sender's sending credentials, for replies that belong to no single workspace. */
  async defaultSenderCredentials(): Promise<{ phoneNumberId: string; accessToken: string } | null> {
    const row = await this.defaultSender();
    if (!row?.accessToken) return null;
    return { phoneNumberId: row.phoneNumberId, accessToken: decryptSecretWithKeys(row.accessToken, getSmtpCredentialsKeys()).plaintext };
  }

  /** Refuses a change that would leave the workspaces on the default sender with nothing to send from. */
  private defaultSenderInUse(): ConflictException {
    return new ConflictException(
      'This number also sends documents for workspaces that have no number of their own. Choose another default sender in the server settings before removing it.',
    );
  }

  private companyId(user: RequestUser): string {
    if (!user.companyId) throw new BadRequestException('Company context is required');
    return user.companyId;
  }

  private async planAllowed(companyId: string): Promise<boolean> {
    const company = await this.prisma.company.findUnique({
      where: { id: companyId },
      select: { subscriptionPlan: true, subscriptionStatus: true, trialEndsAt: true, subscriptionEndsAt: true },
    });
    if (!company) throw new NotFoundException('Company not found');
    return isSubscriptionEntitled(company) && planAllowsFeature(company.subscriptionPlan, WHATSAPP_DOCUMENTS_FEATURE);
  }

  private activeConnection(companyId: string) {
    return this.prisma.channelAccount.findFirst({
      where: { companyId, channel: ChatChannel.WHATSAPP, status: ChannelAccountStatus.ACTIVE },
    });
  }

  private toDto(row: ConnectionRow): WhatsAppConnectionDto {
    return {
      id: row.id,
      wabaId: row.businessAccountId,
      phoneNumberId: row.phoneNumberId,
      displayPhone: row.displayPhone,
      verifiedName: row.verifiedName,
      mode: row.onboardingMode,
      lastError: row.lastError,
      connectedAt: row.updatedAt,
    };
  }

  private async documentKinds(companyId: string): Promise<WhatsAppDocumentKind[]> {
    const row = await this.prisma.whatsAppDocumentSettings.findUnique({ where: { companyId } });
    return (row?.documentKinds ?? []).filter(isWhatsAppDocumentKind);
  }

  /** Everything the settings card needs, including the public values Meta's popup is opened with. */
  async overview(user: RequestUser) {
    const companyId = this.companyId(user);
    const [planAllowed, connection, documentKinds, fallback] = await Promise.all([
      this.planAllowed(companyId),
      this.activeConnection(companyId),
      this.documentKinds(companyId),
      this.defaultSender(),
    ]);
    // Another workspace's number standing in; for its owner it is simply their connection.
    const shared = fallback && fallback.companyId !== companyId ? fallback : null;
    const sender = connection ?? shared;
    const available = this.graph.isConfigured();
    return {
      available,
      planAllowed,
      requiredPlan: planNeededFor(WHATSAPP_DOCUMENTS_FEATURE),
      // Public values: the app id and signup configuration are what Meta's JavaScript SDK is opened with.
      appId: available ? this.graph.appId() : null,
      configId: available ? this.graph.signupConfigId() : null,
      connection: connection ? this.toDto(connection) : null,
      // What documents go from while the workspace has no number of its own.
      defaultSender: shared ? { verifiedName: shared.verifiedName, displayPhone: shared.displayPhone } : null,
      templates: sender ? await this.templates.list(companyId, sender.businessAccountId) : [],
      documentKinds,
      documentOptions: WHATSAPP_DOCUMENT_KIND_KEYS.map((key) => ({ key, label: WHATSAPP_DOCUMENT_KINDS[key] })),
    };
  }

  async connect(user: RequestUser, dto: ConnectWhatsAppBusinessDto): Promise<WhatsAppConnectionDto> {
    const companyId = this.companyId(user);
    if (!this.graph.isConfigured()) throw new BadRequestException('Connecting WhatsApp is not available yet.');
    if (!(await this.planAllowed(companyId))) {
      throw new ForbiddenException(`Sending documents on WhatsApp requires ${planNeededFor(WHATSAPP_DOCUMENTS_FEATURE)}. Upgrade from Settings → Upgrade.`);
    }
    // Connecting another number would switch off the one this workspace shares with the others.
    if (!this.isDefaultSender(dto.phoneNumberId) && this.isDefaultSender((await this.activeConnection(companyId))?.phoneNumberId ?? '')) {
      throw this.defaultSenderInUse();
    }

    const token = await this.metaStep('Meta did not accept the sign-up. Please try connecting again.', () => this.graph.exchangeCode(dto.code));

    // The browser named the business account and number; only Meta can say the token manages them.
    const info = await this.metaStep('Meta could not confirm the connection. Please try again.', () => this.graph.inspectToken(token));
    if (!info.isValid || info.appId !== this.graph.appId() || !info.wabaIds.includes(dto.wabaId)) {
      throw new ForbiddenException('That WhatsApp Business account was not shared with Softdigit. Please connect again and pick it in the Meta window.');
    }
    const numbers = await this.metaStep('Meta could not list the account’s phone numbers. Please try again.', () =>
      this.graph.listPhoneNumbers(dto.wabaId, token),
    );
    const number = numbers.find((row) => row.id === dto.phoneNumberId);
    if (!number) throw new ForbiddenException('That phone number is not in the WhatsApp Business account you shared.');

    // A number belongs to one workspace at a time, and never to the platform's own account.
    const owner = await TenantContext.runWithSystemAccess(() =>
      this.prisma.channelAccount.findUnique({
        where: { channel_phoneNumberId: { channel: ChatChannel.WHATSAPP, phoneNumberId: dto.phoneNumberId } },
        select: { id: true, companyId: true, status: true },
      }),
    );
    if (owner && owner.companyId === null) throw new ConflictException('This number is Softdigit’s own and cannot be connected to a workspace.');
    if (owner && owner.companyId !== companyId && owner.status === ChannelAccountStatus.ACTIVE) {
      throw new ConflictException('This number is already connected to another Softdigit workspace. Disconnect it there first.');
    }

    await this.metaStep('Meta did not let Softdigit receive this account’s message updates. Please try again.', () =>
      this.graph.subscribeApp(dto.wabaId, token),
    );

    // A number that moved to the Cloud API must be registered before it can send. One that stays in
    // the WhatsApp Business app (coexistence) is registered already.
    let pin: string | null = null;
    let lastError: string | null = null;
    if (dto.mode === 'CLOUD') {
      pin = String(randomInt(0, 1_000_000)).padStart(6, '0');
      try {
        await this.graph.registerNumber(dto.phoneNumberId, token, pin);
      } catch (err) {
        lastError = `Registering the number failed: ${(err as Error).message}`;
        this.logger.warn(`WhatsApp registration failed for company ${companyId}: ${(err as Error).message}`);
      }
    }

    const key = getSmtpCredentialsKey();
    const data = {
      companyId,
      channel: ChatChannel.WHATSAPP,
      provider: 'meta',
      businessAccountId: dto.wabaId,
      phoneNumberId: dto.phoneNumberId,
      displayPhone: number.displayPhoneNumber || null,
      verifiedName: number.verifiedName,
      onboardingMode: dto.mode,
      accessToken: encryptSecret(token, key),
      registrationPin: pin ? encryptSecret(pin, key) : null,
      lastError,
      status: ChannelAccountStatus.ACTIVE,
      connectedById: user.id,
      disconnectedAt: null,
    };

    // Another number this workspace had connected stops being used.
    await this.prisma.channelAccount.updateMany({
      where: { companyId, channel: ChatChannel.WHATSAPP, status: ChannelAccountStatus.ACTIVE, phoneNumberId: { not: dto.phoneNumberId } },
      data: { status: ChannelAccountStatus.DISABLED, accessToken: null, registrationPin: null, disconnectedAt: new Date() },
    });
    const saved = !owner
      ? await this.prisma.channelAccount.create({ data })
      : owner.companyId === companyId
        ? await this.prisma.channelAccount.update({ where: { id: owner.id }, data })
        : // A row left by another workspace that disconnected this number: not visible here, so taken over with system access.
          await TenantContext.runWithSystemAccess(() => this.prisma.channelAccount.update({ where: { id: owner.id }, data }));

    await this.audit.logTenant(user, {
      action: AuditAction.CREATE,
      entityType: 'WHATSAPP_BUSINESS_NUMBER',
      entityId: saved.id,
      newValues: { wabaId: dto.wabaId, phoneNumberId: dto.phoneNumberId, displayPhone: saved.displayPhone, mode: dto.mode, lastError },
    });
    this.logger.log(`WhatsApp number ${saved.displayPhone ?? saved.phoneNumberId} connected by company ${companyId}`);
    this.prepareTemplates(companyId, await this.documentKinds(companyId));
    return this.toDto(saved);
  }

  async disconnect(user: RequestUser): Promise<{ disconnected: boolean }> {
    const companyId = this.companyId(user);
    const row = await this.activeConnection(companyId);
    if (!row) return { disconnected: false };
    if (this.isDefaultSender(row.phoneNumberId)) throw this.defaultSenderInUse();

    // Best effort: stop Meta sending this account's updates here. The token is dropped either way.
    if (row.businessAccountId && row.accessToken) {
      try {
        const token = decryptSecretWithKeys(row.accessToken, getSmtpCredentialsKeys()).plaintext;
        await this.graph.unsubscribeApp(row.businessAccountId, token);
      } catch (err) {
        this.logger.warn(`Unsubscribing WhatsApp account for company ${companyId} failed: ${(err as Error).message}`);
      }
    }

    await this.prisma.channelAccount.update({
      where: { id: row.id },
      data: { status: ChannelAccountStatus.DISABLED, accessToken: null, registrationPin: null, disconnectedAt: new Date() },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.DELETE,
      entityType: 'WHATSAPP_BUSINESS_NUMBER',
      entityId: row.id,
      oldValues: { phoneNumberId: row.phoneNumberId, displayPhone: row.displayPhone },
    });
    return { disconnected: true };
  }

  async updateDocuments(user: RequestUser, dto: UpdateWhatsAppDocumentsDto) {
    const companyId = this.companyId(user);
    if (!(await this.planAllowed(companyId))) {
      throw new ForbiddenException(`Sending documents on WhatsApp requires ${planNeededFor(WHATSAPP_DOCUMENTS_FEATURE)}. Upgrade from Settings → Upgrade.`);
    }
    // Kept in the fixed order of the options, without repeats.
    const documentKinds = WHATSAPP_DOCUMENT_KIND_KEYS.filter((key) => dto.documentKinds.includes(key));
    const before = await this.documentKinds(companyId);
    await this.prisma.whatsAppDocumentSettings.upsert({
      where: { companyId },
      create: { companyId, documentKinds, updatedById: user.id },
      update: { documentKinds, updatedById: user.id },
    });
    await this.audit.logTenant(user, {
      action: AuditAction.UPDATE,
      entityType: 'WHATSAPP_DOCUMENT_SETTINGS',
      entityId: companyId,
      oldValues: { documentKinds: before },
      newValues: { documentKinds },
    });
    this.prepareTemplates(companyId, documentKinds);
    return { documentKinds };
  }

  /**
   * Submits the chosen kinds' templates to Meta in the background, so they are usually approved
   * before the first document is sent. A failure here is retried when a document is sent.
   */
  private prepareTemplates(companyId: string, kinds: WhatsAppDocumentKind[]) {
    if (!kinds.length) return;
    // Its own tenant scope, outside the request's transaction (which ends before this does).
    void TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => {
      for (const kind of kinds) {
        const creds = await this.credentialsFor(companyId, kind);
        if (creds) await this.templates.ensure(creds, kind);
      }
    }).catch((err) => this.logger.warn(`Preparing WhatsApp templates for company ${companyId} failed: ${(err as Error).message}`));
  }

  /**
   * The credentials this workspace sends `kind` with: its own connected number, else the default
   * sender; on a plan that includes WhatsApp documents, and with the kind switched on. Null otherwise.
   */
  async credentialsFor(
    companyId: string,
    kind: WhatsAppDocumentKind,
    options: { anyKind?: boolean } = {},
  ): Promise<WhatsAppBusinessCredentials | null> {
    const [kinds, own] = await Promise.all([this.documentKinds(companyId), this.activeConnection(companyId)]);
    if (!options.anyKind && !kinds.includes(kind)) return null;
    const row = own?.accessToken ? own : await this.defaultSender();
    if (!row?.accessToken || !(await this.planAllowed(companyId))) return null;
    return {
      companyId,
      wabaId: row.businessAccountId,
      phoneNumberId: row.phoneNumberId,
      accessToken: decryptSecretWithKeys(row.accessToken, getSmtpCredentialsKeys()).plaintext,
    };
  }

  /** Whether a phone number id belongs to a workspace's own connected number (not the platform's). */
  async isWorkspaceNumber(phoneNumberId: string): Promise<boolean> {
    return Boolean(await this.workspaceOfNumber(phoneNumberId));
  }

  /**
   * The workspace whose own number this is (or was: delivery reports and STOP replies for messages
   * sent before a disconnect still belong to it); null for any other number.
   */
  async workspaceOfNumber(phoneNumberId: string): Promise<string | null> {
    const row = await TenantContext.runWithSystemAccess(() =>
      this.prisma.channelAccount.findUnique({
        where: { channel_phoneNumberId: { channel: ChatChannel.WHATSAPP, phoneNumberId } },
        select: { companyId: true },
      }),
    );
    return row?.companyId ?? null;
  }

  /** Whether the workspace can send documents on WhatsApp at all: on a plan with it, with a number to send from. */
  async canSendDocuments(companyId: string): Promise<boolean> {
    const own = await this.activeConnection(companyId);
    const row = own?.accessToken ? own : await this.defaultSender();
    return Boolean(row?.accessToken) && (await this.planAllowed(companyId));
  }

  private async metaStep<T>(message: string, fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (err) {
      if (err instanceof MetaGraphError) {
        this.logger.warn(`Meta step failed (${err.status}): ${err.message}`);
        throw new BadGatewayException(`${message} (Meta: ${err.message})`);
      }
      throw err;
    }
  }
}
