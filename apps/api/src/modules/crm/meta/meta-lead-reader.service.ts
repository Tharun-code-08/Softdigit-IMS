import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { decryptSecretWithKeys, getSmtpCredentialsKeys } from '../../../common/crypto/secret-cipher';
import { PrismaService } from '../../../prisma/prisma.service';
import { MetaGraphClient, MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import type { Typed } from '../forms/form-content';
import { typedLead, type MetaLead } from './meta-payload';

export const pageToken = (stored: string) => decryptSecretWithKeys(stored, getSmtpCredentialsKeys()).plaintext;

/** Meta's own words, with what to do when the sign-in or its rights are the reason. */
export const refusal = (error: MetaGraphError) => {
  const signIn = error.status === 401 || error.status === 403 || [10, 190].includes(error.code ?? 0) || (error.code ?? 0) >= 200 && (error.code ?? 0) < 300;
  const words = error.message.slice(0, 200).replace(/\.$/, '');
  return signIn ? `${words}. Connect the Page again to sign in anew.` : words;
};

/** The second half of a Facebook or Instagram lead (#1092): Meta's notice is kept at once, the lead is asked for here. */
@Injectable()
export class MetaLeadReader {
  constructor(
    private readonly prisma: PrismaService,
    private readonly graph: MetaGraphClient,
  ) {}

  /** Runs as the company of the row. Throws when the lead cannot be read now, so the intake tries again later. */
  async read(submissionId: string): Promise<void> {
    const row = await this.prisma.crmSubmission.findUniqueOrThrow({ where: { id: submissionId } });
    const notice = row.data as unknown as Typed;
    if (!notice.unread) return;
    const page = await this.prisma.crmMetaPage.findFirst({ where: { companyId: row.companyId, pageId: notice.metaPage } });
    if (!page) throw new Error('The Page of this lead is not connected');
    const form = await this.prisma.crmForm.findFirstOrThrow({ where: { companyId: row.companyId, id: row.formId } });
    let lead: MetaLead;
    try {
      lead = await this.graph.getLead(row.externalId, pageToken(page.accessToken));
      // An answer cut off on the way reads as empty: saved, it would be a lead with nothing in it.
      if (!Array.isArray(lead.field_data)) throw new MetaGraphError('Meta sent no answers for this lead', 502);
    } catch (error) {
      // Shown beside the Page, so the company sees that it has to sign in again.
      if (error instanceof MetaGraphError) await this.prisma.crmMetaPage.updateMany({ where: { id: page.id }, data: { lastError: refusal(error) } });
      throw error;
    }
    const { typed, isTest } = typedLead(lead, form.campaign);
    await this.prisma.crmSubmission.updateMany({ where: { id: row.id, state: 'NEW' }, data: { isTest, data: { ...typed, metaPage: page.pageId } as unknown as Prisma.InputJsonValue } });
    if (page.lastError) await this.prisma.crmMetaPage.updateMany({ where: { id: page.id }, data: { lastError: null } });
  }
}
