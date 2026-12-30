import { randomBytes } from 'node:crypto';
import { BadGatewayException, BadRequestException, ConflictException, ForbiddenException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { AuditAction, Prisma, type CrmWaTemplate } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { MetaGraphClient, MetaGraphError, type MetaTemplate } from '../../whatsapp-business/meta-graph.client';
import { WhatsAppBusinessService, type SenderAccount } from '../../whatsapp-business/whatsapp-business.service';
import type { TemplateDto } from './inbox.dto';
import { metaName, readTemplateText } from './template-text';

/** Meta usually answers within minutes, at times after a day: a waiting one is asked about again after this long. */
const ASK_AGAIN_MS = 60_000;

const json = (row: CrmWaTemplate) => ({ id: row.id, title: row.title, language: row.language, category: row.category, body: row.body, variables: row.variables, status: row.status, rejectedReason: row.rejectedReason });

/** The company's own WhatsApp messages (#1092): written here, approved by Meta, sent after the 24 hours. */
@Injectable()
export class TemplatesService {
  private readonly logger = new Logger(TemplatesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly business: WhatsAppBusinessService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
  ) {}

  /** The company's own connected number: templates belong to its business account. */
  private async account(companyId: string): Promise<SenderAccount & { businessAccountId: string }> {
    const row = await this.prisma.channelAccount.findFirst({ where: { companyId, channel: 'WHATSAPP', status: 'ACTIVE' }, select: { phoneNumberId: true } });
    const account = row ? await this.business.senderAccount(row.phoneNumberId) : null;
    if (!account?.businessAccountId || account.ownerCompanyId !== companyId) throw new ConflictException({ code: 'NOT_CONNECTED', message: 'Connect your own WhatsApp number first' });
    return account as SenderAccount & { businessAccountId: string };
  }

  private only(user: RequestUser): string {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('The inbox is not for API keys or support access');
    return requireCompanyId(user);
  }

  /** The list, with what Meta says of the ones that wait. */
  async list(user: RequestUser) {
    const companyId = this.only(user);
    const rows = await this.prisma.crmWaTemplate.findMany({ where: { companyId }, orderBy: [{ createdAt: 'desc' }], take: 200 });
    const waiting = rows.filter((row) => row.status === 'PENDING' && row.checkedAt.getTime() < Date.now() - ASK_AGAIN_MS).slice(0, 10);
    if (waiting.length === 0) return rows.map(json);
    try {
      const account = await this.account(companyId);
      for (const row of waiting.filter((one) => one.wabaId === account.businessAccountId)) {
        const found = await this.atMeta(row, account.accessToken());
        Object.assign(row, await this.prisma.crmWaTemplate.update({ where: { id: row.id }, data: { ...this.answer(found), checkedAt: new Date() } }));
      }
    } catch (error) {
      this.logger.warn(`Templates of company ${companyId} were not checked: ${error instanceof Error ? error.message : String(error)}`);
    }
    return rows.map(json);
  }

  private async atMeta(row: CrmWaTemplate, token: string) {
    return (await this.graph.templatesNamed(row.wabaId, token, row.name)).find((one) => one.language === row.language);
  }

  private answer(found: MetaTemplate | undefined) {
    if (!found) return {};
    return { status: found.status, rejectedReason: found.rejectedReason && found.rejectedReason !== 'NONE' ? found.rejectedReason : null, ...(found.category ? { category: found.category } : {}) };
  }

  /**
   * The message as Meta has it at this moment, asked before every send: Meta can stop an approved message, or
   * file it as an offer later, and then other people may get it.
   */
  async asOfNow(row: CrmWaTemplate, token: string): Promise<CrmWaTemplate> {
    let found: MetaTemplate | undefined;
    try {
      found = await this.atMeta(row, token);
    } catch (error) {
      this.logger.warn(`Template ${row.name} was not checked: ${error instanceof Error ? error.message : String(error)}`);
      throw new BadGatewayException('WhatsApp did not answer. Try again in a moment');
    }
    return this.prisma.crmWaTemplate.update({ where: { id: row.id }, data: { ...(found ? this.answer(found) : { status: 'DISABLED' }), checkedAt: new Date() } });
  }

  async create(user: RequestUser, dto: TemplateDto) {
    const companyId = this.only(user);
    const text = readTemplateText(dto.body);
    if ('problem' in text) throw new BadRequestException(text.problem);
    const account = await this.account(companyId);
    const name = metaName(dto.title, randomBytes(3).toString('hex'));
    let created: { id: string; status: string };
    try {
      created = await this.graph.createTemplate(account.businessAccountId, account.accessToken(), {
        name, language: dto.language, category: dto.category,
        components: [{ type: 'BODY', text: text.body, ...(text.variables.length ? { example: { body_text: [text.variables] } } : {}) }],
      });
    } catch (error) {
      if (error instanceof MetaGraphError) throw new BadGatewayException(`WhatsApp did not take the message (Meta: ${error.message})`);
      throw error;
    }
    const row = await this.prisma.crmWaTemplate.create({ data: { companyId, wabaId: account.businessAccountId, title: dto.title, name, language: dto.language, category: dto.category, body: text.body, variables: text.variables, status: created.status, metaTemplateId: created.id, createdById: user.id } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_wa_template', entityId: row.id, metadata: { name, category: dto.category } });
    return json(row);
  }

  async remove(user: RequestUser, id: string) {
    const companyId = this.only(user);
    const row = await this.prisma.crmWaTemplate.findFirst({ where: { id, companyId } });
    if (!row) throw new NotFoundException('Message not found');
    try {
      const account = await this.account(companyId);
      if (account.businessAccountId === row.wabaId) await this.graph.deleteTemplate(row.wabaId, account.accessToken(), row.name);
    } catch (error) {
      // Gone here is what counts: Meta's copy cannot be sent from the CRM any more.
      this.logger.warn(`Template ${row.name} was not removed at Meta: ${error instanceof Error ? error.message : String(error)}`);
    }
    await this.prisma.crmWaTemplate.delete({ where: { id } }).catch((error) => {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2025')) throw error;
    });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_wa_template', entityId: id, metadata: { name: row.name } });
    return { id };
  }
}
