import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type CrmMetaPage, Prisma } from '@prisma/client';
import { encryptSecret, getSmtpCredentialsKey } from '../../../common/crypto/secret-cipher';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { MetaGraphClient, MetaGraphError } from '../../whatsapp-business/meta-graph.client';
import { LeadsService } from '../leads/leads.service';
import { pageToken, refusal } from './meta-lead-reader.service';

/** The notices of a Page that are still to be read. */
const ofPage = (companyId: string, pageId: string) => ({ companyId, via: 'META' as const, data: { path: ['metaPage'], equals: pageId } });

/** A company's Facebook Pages (#1092): signed in with Meta, each feeds one of the company's lead forms. */
@Injectable()
export class MetaPagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly graph: MetaGraphClient,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  /** A Page is the company's, not one shop's. */
  private async companyOf(user: RequestUser): Promise<string> {
    const { scope } = await this.leads.open(user);
    if (!scope.company) throw new ForbiddenException('Only somebody who looks after the whole company can connect a Facebook Page');
    return scope.companyId;
  }

  private async one(companyId: string, id: string): Promise<CrmMetaPage> {
    const page = await this.prisma.crmMetaPage.findFirst({ where: { companyId, id } });
    if (!page) throw new NotFoundException('Page not found');
    return page;
  }

  /** What the browser needs to open Meta's sign-in. None when this server is not set up for lead ads. */
  private login(): { appId: string; configId: string } | null {
    const configId = this.config.get<string>('META_LEADS_CONFIG_ID')?.trim();
    const ready = configId && this.graph.appId() && this.graph.appSecret() && this.config.get<string>('META_LEADS_VERIFY_TOKEN')?.trim();
    return ready ? { appId: this.graph.appId(), configId } : null;
  }

  async list(user: RequestUser) {
    const companyId = await this.companyOf(user);
    const pages = await this.prisma.crmMetaPage.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' }, take: 100 });
    const forms = await this.prisma.crmForm.findMany({ where: { companyId, bookingPage: null }, orderBy: { createdAt: 'desc' }, take: 100, select: { id: true, name: true } });
    return {
      login: this.login(),
      forms,
      pages: await Promise.all(
        pages.map(async (page) => {
          const counts = await this.prisma.crmSubmission.groupBy({ by: ['state', 'isTest'], where: ofPage(companyId, page.pageId), _count: { _all: true } });
          const total = (test: (row: (typeof counts)[number]) => boolean) => counts.filter(test).reduce((sum, row) => sum + row._count._all, 0);
          return {
            id: page.id,
            pageId: page.pageId,
            name: page.name,
            formId: page.formId,
            lastError: page.lastError,
            received: total((row) => !row.isTest),
            waiting: total((row) => row.state === 'NEW'),
            failed: total((row) => row.state === 'FAILED'),
            tests: total((row) => row.isTest),
          };
        }),
      ),
    };
  }

  /** The Pages the person chose in Meta's sign-in. A Page another company connected stays theirs. */
  async connect(user: RequestUser, code: string) {
    const companyId = await this.companyOf(user);
    if (!this.login()) throw new BadRequestException('Facebook sign-in is not set up on this server');
    const pages = await this.asked(async () => {
      const token = await this.graph.exchangeCode(code);
      const info = await this.graph.inspectToken(token);
      if (!info.isValid || info.appId !== this.graph.appId()) throw new BadRequestException('This sign-in was not made for this app');
      const listed = await this.graph.listPages(token);
      if (listed.length > 0) return listed;
      // One Meta will not hand out does not spoil the others.
      const each = await Promise.all(info.pageIds.slice(0, 50).map((pageId) => this.graph.getPage(pageId, token).catch((error: unknown) => {
        if (error instanceof MetaGraphError) return null;
        throw error;
      })));
      return each.filter((page) => page !== null);
    });
    if (pages.length === 0) throw new BadRequestException('Meta gave no Page. Sign in again and choose your Page.');

    let added = 0;
    const taken: string[] = [];
    for (const page of pages) {
      const accessToken = encryptSecret(page.token, getSmtpCredentialsKey());
      const mine = await this.prisma.crmMetaPage.findFirst({ where: { companyId, pageId: page.id } });
      if (mine) {
        await this.prisma.crmMetaPage.update({ where: { id: mine.id }, data: { name: page.name, accessToken, lastError: null } });
        // One Page Meta refuses must not stop the others: the reason is shown beside it.
        if (mine.formId) await this.graph.subscribePageLeads(page.id, page.token).catch((error: unknown) => this.refused(mine.id, error));
        // What could not be read with the old sign-in is tried again with this one.
        await this.prisma.crmSubmission.updateMany({ where: { ...ofPage(companyId, page.id), state: { in: ['NEW', 'FAILED'] } }, data: { state: 'NEW', attempts: 0 } });
        continue;
      }
      try {
        const row = await this.prisma.crmMetaPage.create({ data: { companyId, pageId: page.id, name: page.name, accessToken, connectedById: user.id } });
        await this.log(user, row.id, AuditAction.CREATE, { page: page.name });
        added += 1;
      } catch (error) {
        if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
        taken.push(page.name);
      }
    }
    return { added, taken };
  }

  /** Which lead form a Page feeds; none stops it. */
  async link(user: RequestUser, id: string, formId: string | null) {
    const companyId = await this.companyOf(user);
    const page = await this.one(companyId, id);
    if (formId) {
      if (!(await this.prisma.crmForm.count({ where: { companyId, id: formId, bookingPage: null } }))) throw new BadRequestException('Choose one of your lead forms');
      await this.asked(() => this.graph.subscribePageLeads(page.pageId, pageToken(page.accessToken)));
    } else {
      await this.stopHearing(page);
    }
    await this.prisma.crmMetaPage.update({ where: { id }, data: { formId, lastError: null } });
    await this.log(user, id, AuditAction.UPDATE, { page: page.name, formId: formId ?? '' });
    return { id };
  }

  async remove(user: RequestUser, id: string) {
    const companyId = await this.companyOf(user);
    const page = await this.one(companyId, id);
    await this.stopHearing(page);
    // Notices not read yet hold only Meta's number for the lead, and nothing can read them any more.
    const unread = await this.prisma.crmSubmission.findMany({ where: { ...ofPage(companyId, page.pageId), leadId: null }, select: { id: true, data: true } });
    await this.prisma.crmSubmission.deleteMany({ where: { companyId, id: { in: unread.filter((row) => (row.data as { unread?: boolean }).unread).map((row) => row.id) } } });
    await this.prisma.crmMetaPage.delete({ where: { id } });
    await this.log(user, id, AuditAction.DELETE, { page: page.name });
    return { id };
  }

  /** Meta may no longer take the token: the Page is then stopped here all the same. */
  private async stopHearing(page: CrmMetaPage): Promise<void> {
    if (!page.formId) return;
    await this.graph.unsubscribePage(page.pageId, pageToken(page.accessToken)).catch(() => undefined);
  }

  private async refused(id: string, error: unknown): Promise<void> {
    if (!(error instanceof MetaGraphError)) throw error;
    await this.prisma.crmMetaPage.update({ where: { id }, data: { lastError: refusal(error) } });
  }

  /** Meta's own words to the person, when it refuses. */
  private async asked<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error) {
      if (error instanceof MetaGraphError) throw new BadRequestException(error.message);
      throw error;
    }
  }

  private log(user: RequestUser, entityId: string, action: AuditAction, values: Record<string, string>) {
    return this.audit.log({ companyId: user.companyId, userId: user.id, action, entityType: 'CrmMetaPage', entityId, newValues: values });
  }
}
