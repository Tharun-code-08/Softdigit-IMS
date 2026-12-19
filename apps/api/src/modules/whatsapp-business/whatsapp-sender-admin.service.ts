import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ChannelAccountStatus, ChatChannel } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import { PrismaService } from '../../prisma/prisma.service';
import { WHATSAPP_DOCUMENT_KIND_KEYS, WHATSAPP_DOCUMENT_KINDS, type WhatsAppDocumentKind } from './whatsapp-business.constants';
import { PLATFORM_SENDER_NAME, WhatsAppBusinessService, type SenderAccount } from './whatsapp-business.service';
import { WhatsAppTemplatesService } from './whatsapp-templates.service';

export type SenderSource = 'PLATFORM' | 'OWN' | 'SHARED';
export type TemplateStatus = { kind: WhatsAppDocumentKind; label: string; status: string; rejectedReason: string | null };
export type SenderOption = {
  phoneNumberId: string;
  source: SenderSource;
  verifiedName: string | null;
  displayPhone: string | null;
  templates: TemplateStatus[];
  /** Every document template is approved, so the workspace can be moved to this account. */
  ready: boolean;
};
export type WorkspaceSenderView = {
  /** The administrator's choice; null: automatic (own number, else the default). */
  choice: string | null;
  /** The number documents go from now; null when there is none. */
  current: string | null;
  options: SenderOption[];
  /** Softdigit's own account is not set up on the server, so it is not listed. */
  platformMissing: boolean;
};

const NOT_SUBMITTED = 'NOT_SUBMITTED';

/**
 * Which WhatsApp account a workspace's documents go from, as a platform administrator sees and
 * chooses it. An account is offered for a workspace when it is Softdigit's own, the workspace's
 * connected number, or a number listed as shared; it can be chosen once Meta has approved all of
 * the document templates in it.
 */
@Injectable()
export class WhatsAppSenderAdminService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly templates: WhatsAppTemplatesService,
  ) {}

  private inWorkspace<T>(companyId: string, fn: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, fn);
  }

  private async assertWorkspace(companyId: string): Promise<void> {
    const company = await TenantContext.runWithSystemAccess(() => this.prisma.company.findUnique({ where: { id: companyId }, select: { id: true } }));
    if (!company) throw new NotFoundException('Workspace not found');
  }

  /** The accounts this workspace may be given, Softdigit's first. */
  private async accounts(companyId: string): Promise<Array<{ source: SenderSource; account: SenderAccount }>> {
    const own = await TenantContext.runWithSystemAccess(() =>
      this.prisma.channelAccount.findFirst({
        where: { companyId, channel: ChatChannel.WHATSAPP, status: ChannelAccountStatus.ACTIVE },
        select: { phoneNumberId: true },
      }),
    );
    const found: Array<{ source: SenderSource; account: SenderAccount }> = [];
    const platform = this.business.platformSender();
    if (platform) found.push({ source: 'PLATFORM', account: platform });
    for (const phoneNumberId of new Set([own?.phoneNumberId ?? '', ...this.business.sharedSenderIds()])) {
      if (!phoneNumberId || phoneNumberId === platform?.phoneNumberId) continue;
      const account = await this.business.senderAccount(phoneNumberId);
      if (account) found.push({ source: account.ownerCompanyId === companyId ? 'OWN' : 'SHARED', account });
    }
    return found;
  }

  /** What is on record for an account's templates. Every workspace using it shares them at Meta. */
  private async templateStates(businessAccountId: string | null): Promise<TemplateStatus[]> {
    const rows = businessAccountId
      ? await TenantContext.runWithSystemAccess(() =>
          this.prisma.whatsAppMessageTemplate.findMany({ where: { wabaId: businessAccountId }, orderBy: { updatedAt: 'desc' } }),
        )
      : [];
    return WHATSAPP_DOCUMENT_KIND_KEYS.map((kind) => {
      const mine = rows.filter((row) => row.kind === kind);
      // Approved for anyone is approved; otherwise the newest answer stands.
      const row = mine.find((r) => r.status === 'APPROVED') ?? mine[0];
      return { kind, label: WHATSAPP_DOCUMENT_KINDS[kind], status: row?.status ?? NOT_SUBMITTED, rejectedReason: row?.rejectedReason ?? null };
    });
  }

  async view(companyId: string): Promise<WorkspaceSenderView> {
    await this.assertWorkspace(companyId);
    const options: SenderOption[] = [];
    for (const { source, account } of await this.accounts(companyId)) {
      const templates = await this.templateStates(account.businessAccountId);
      options.push({
        phoneNumberId: account.phoneNumberId,
        source,
        ...(await this.business.named(account)),
        templates,
        ready: templates.every((t) => t.status === 'APPROVED'),
      });
    }
    const [settings, sender] = await this.inWorkspace(companyId, () =>
      Promise.all([
        this.prisma.whatsAppDocumentSettings.findUnique({ where: { companyId }, select: { senderPhoneNumberId: true } }),
        this.business.senderFor(companyId),
      ]),
    );
    return {
      choice: settings?.senderPhoneNumberId ?? null,
      current: sender?.phoneNumberId ?? null,
      options,
      platformMissing: !this.business.platformSender(),
    };
  }

  private async offered(companyId: string, phoneNumberId: string): Promise<SenderAccount> {
    const found = (await this.accounts(companyId)).find((o) => o.account.phoneNumberId === phoneNumberId);
    if (!found) throw new BadRequestException('That account cannot be used for this workspace.');
    return found.account;
  }

  /**
   * Sends Meta any document template the account does not have, and reads back the status of the
   * rest. Kept against the workspace, as its sends use them.
   */
  async submitTemplates(companyId: string, phoneNumberId: string): Promise<WorkspaceSenderView> {
    await this.assertWorkspace(companyId);
    const account = await this.offered(companyId, phoneNumberId);
    const creds = { companyId, wabaId: account.businessAccountId, phoneNumberId: account.phoneNumberId, accessToken: account.accessToken() };
    await this.inWorkspace(companyId, async () => {
      for (const kind of WHATSAPP_DOCUMENT_KIND_KEYS) await this.templates.ensure(creds, kind);
    });
    return this.view(companyId);
  }

  /** Moves the workspace to an account (or back to automatic with null). Returns what it was before. */
  async choose(companyId: string, phoneNumberId: string | null): Promise<{ before: string | null; view: WorkspaceSenderView }> {
    await this.assertWorkspace(companyId);
    if (phoneNumberId) {
      const view = await this.submitTemplates(companyId, phoneNumberId);
      const option = view.options.find((o) => o.phoneNumberId === phoneNumberId);
      if (!option?.ready) {
        const waiting = (option?.templates ?? []).filter((t) => t.status !== 'APPROVED').map((t) => `${t.label} (${t.status.toLowerCase().replace(/_/g, ' ')})`);
        throw new ConflictException(
          `${option?.verifiedName ?? PLATFORM_SENDER_NAME} cannot send for this workspace yet. Waiting for Meta to approve: ${waiting.join(', ')}.`,
        );
      }
    }
    const before = await this.inWorkspace(companyId, async () => {
      const row = await this.prisma.whatsAppDocumentSettings.findUnique({ where: { companyId }, select: { senderPhoneNumberId: true } });
      await this.prisma.whatsAppDocumentSettings.upsert({
        where: { companyId },
        create: { companyId, senderPhoneNumberId: phoneNumberId },
        update: { senderPhoneNumberId: phoneNumberId },
      });
      return row?.senderPhoneNumberId ?? null;
    });
    return { before, view: await this.view(companyId) };
  }
}
