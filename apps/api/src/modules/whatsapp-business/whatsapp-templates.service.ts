import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { MetaGraphClient, MetaGraphError } from './meta-graph.client';
import type { WhatsAppDocumentKind } from './whatsapp-business.constants';
import type { WhatsAppBusinessCredentials } from './whatsapp-business.service';
import { samplePdf, templateCreateRequest, WHATSAPP_DOCUMENT_TEMPLATES, WHATSAPP_TEMPLATE_LANGUAGE } from './whatsapp-templates';

export type TemplateState = { name: string; language: string; status: string; rejectedReason: string | null };

/** Meta's template statuses that can never become sendable without a new template. */
const FINAL_REFUSALS = new Set(['REJECTED', 'DISABLED']);

/**
 * The document templates in a workspace's own WhatsApp Business account. A template is created
 * the first time it is needed (a kind switched on, or a document to send), then its status is
 * read back from Meta until it is approved. Meta usually reviews utility templates in minutes.
 */
@Injectable()
export class WhatsAppTemplatesService {
  private readonly logger = new Logger(WhatsAppTemplatesService.name);
  private exampleHandle: { token: string; handle: string } | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: MetaGraphClient,
  ) {}

  /**
   * The template for `kind` in this account, created at Meta if it does not exist yet, with its
   * status brought up to date unless it is already approved.
   */
  async ensure(creds: WhatsAppBusinessCredentials, kind: WhatsAppDocumentKind): Promise<TemplateState> {
    const def = WHATSAPP_DOCUMENT_TEMPLATES[kind];
    const wabaId = creds.wabaId ?? '';
    const where = { companyId_wabaId_kind: { companyId: creds.companyId, wabaId, kind } };
    const row = await this.prisma.whatsAppMessageTemplate.findUnique({ where });
    if (row && row.name === def.name && row.status === 'APPROVED') {
      return { name: row.name, language: row.language, status: row.status, rejectedReason: null };
    }

    let status = 'PENDING';
    let metaTemplateId: string | null = row?.metaTemplateId ?? null;
    let rejectedReason: string | null = null;
    try {
      const existing = await this.graph.findTemplate(wabaId, creds.accessToken, def.name);
      if (existing) {
        status = existing.status;
        metaTemplateId = existing.id;
        rejectedReason = existing.rejectedReason && existing.rejectedReason !== 'NONE' ? existing.rejectedReason : null;
      } else {
        const handle = await this.exampleHandleFor(creds.accessToken);
        const created = await this.graph.createTemplate(wabaId, creds.accessToken, templateCreateRequest(kind, handle));
        status = created.status;
        metaTemplateId = created.id;
      }
    } catch (err) {
      const message = err instanceof MetaGraphError ? err.message : (err as Error).message;
      this.logger.warn(`WhatsApp template ${def.name} for company ${creds.companyId}: ${message}`);
      status = row?.status && row.status !== 'FAILED' ? row.status : 'FAILED';
      rejectedReason = message;
    }

    const saved = await this.prisma.whatsAppMessageTemplate.upsert({
      where,
      create: { companyId: creds.companyId, wabaId, kind, name: def.name, language: WHATSAPP_TEMPLATE_LANGUAGE, status, metaTemplateId, rejectedReason },
      update: { name: def.name, language: WHATSAPP_TEMPLATE_LANGUAGE, status, metaTemplateId, rejectedReason },
    });
    return { name: saved.name, language: saved.language, status: saved.status, rejectedReason: saved.rejectedReason };
  }

  /** Whether a template state can never be sent (Meta turned it down for good). */
  static isRefused(state: TemplateState): boolean {
    return FINAL_REFUSALS.has(state.status);
  }

  /** The templates stored for this account, by kind, for the settings card. */
  async list(companyId: string, wabaId: string | null) {
    if (!wabaId) return [];
    const rows = await this.prisma.whatsAppMessageTemplate.findMany({ where: { companyId, wabaId } });
    return rows.map((row) => ({ kind: row.kind, name: row.name, status: row.status, rejectedReason: row.rejectedReason }));
  }

  /** The sample PDF's upload handle; uploaded once per token and reused for every template. */
  private async exampleHandleFor(token: string): Promise<string> {
    if (this.exampleHandle?.token === token) return this.exampleHandle.handle;
    const handle = await this.graph.uploadExampleFile(token, samplePdf(), 'sample-document.pdf', 'application/pdf');
    this.exampleHandle = { token, handle };
    return handle;
  }
}
