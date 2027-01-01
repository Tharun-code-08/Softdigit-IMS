import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { LeadsService } from '../leads/leads.service';
import type { ArticleDto, ArticlesQueryDto } from './articles.dto';

const MOST = 500;
const SHOWN = { id: true, title: true, body: true, labels: true, updatedAt: true } as const;

/**
 * What staff look up while they answer (#1175): how something is set up, what the warranty covers. The whole company
 * reads the same articles; only staff see them, a customer gets what somebody puts into an answer.
 */
@Injectable()
export class ArticlesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly audit: AuditService,
  ) {}

  async list(user: RequestUser, { q, label }: ArticlesQueryDto) {
    const { companyId } = (await this.leads.open(user)).scope;
    const has = (text: string) => ({ contains: text, mode: 'insensitive' as const });
    // Every word has to be there, in whatever order.
    const typed = (q ?? '').split(/\s+/).filter(Boolean).slice(0, 8);
    const where: Prisma.CrmArticleWhereInput = { companyId, ...(label ? { labels: { has: label } } : {}), AND: typed.map((word) => ({ OR: [{ title: has(word) }, { body: has(word) }, { labels: { has: word } }] })) };
    const [items, all] = await Promise.all([
      this.prisma.crmArticle.findMany({ where, select: SHOWN, orderBy: [{ title: 'asc' }, { id: 'asc' }], take: 50 }),
      this.prisma.crmArticle.findMany({ where: { companyId }, select: { labels: true }, take: MOST }),
    ]);
    return { items, labels: [...new Set(all.flatMap((one) => one.labels))].sort((a, b) => a.localeCompare(b)) };
  }

  async create(user: RequestUser, dto: ArticleDto) {
    const { companyId } = (await this.leads.open(user)).scope;
    if ((await this.prisma.crmArticle.count({ where: { companyId } })) >= MOST) throw new BadRequestException(`A company can have ${MOST} articles. Delete one first.`);
    const made = await this.prisma.crmArticle.create({ data: { companyId, title: dto.title, body: dto.body, labels: dto.labels, createdById: user.id }, select: SHOWN });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_article', entityId: made.id, metadata: { title: made.title } });
    return made;
  }

  private async mine(user: RequestUser, id: string) {
    const { companyId } = (await this.leads.open(user)).scope;
    const found = await this.prisma.crmArticle.findFirst({ where: { id, companyId }, select: SHOWN });
    if (!found) throw new NotFoundException('Article not found');
    return found;
  }

  async update(user: RequestUser, id: string, dto: ArticleDto) {
    await this.mine(user, id);
    const changed = await this.prisma.crmArticle.update({ where: { id }, data: { title: dto.title, body: dto.body, labels: dto.labels }, select: SHOWN });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_article', entityId: id, metadata: { title: changed.title } });
    return changed;
  }

  async remove(user: RequestUser, id: string) {
    const { title } = await this.mine(user, id);
    await this.prisma.crmArticle.delete({ where: { id } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_article', entityId: id, metadata: { title } });
    return { id };
  }
}
