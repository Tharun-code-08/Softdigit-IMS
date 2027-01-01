import { randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { managesShop } from '../access/crm-access';
import { PublicFormsService } from '../forms/public-forms.service';
import { LeadsService } from '../leads/leads.service';
import { siteAddress } from './site-address';
import type { SiteChatDto } from './site-chats.dto';

const MOST = 20;

/** The chat boxes of a company for its own website (#1175): each belongs to a shop and works only on the addresses it names. */
@Injectable()
export class SiteChatsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly forms: PublicFormsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private async scoped(user: RequestUser) {
    const { scope } = await this.leads.open(user);
    return { scope, where: { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.managedShopIds } }) } satisfies Prisma.CrmSiteChatWhereInput };
  }

  async list(user: RequestUser) {
    const { scope, where } = await this.scoped(user);
    const boxes = await this.prisma.crmSiteChat.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: MOST });
    const chats = await this.prisma.crmConversation.groupBy({ by: ['account'], where: { companyId: scope.companyId, channel: 'WEBSITE', account: { in: boxes.map((one) => one.id) } }, _count: { _all: true }, orderBy: { account: 'asc' } });
    return {
      /** Where this server is reached from outside, when it differs from where the web app asks. */
      base: this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null,
      protection: this.forms.siteKey() !== null,
      boxes: boxes.map(({ id, name, shopId, active, colour, greeting, consent, origins, publicKey }) => ({ id, name, shopId, active, colour, greeting, consent, origins, path: `/api/v1/public/crm/chat/${publicKey}/box.js`, chats: chats.find((one) => one.account === id)?._count._all ?? 0 })),
    };
  }

  private async checked(user: RequestUser, dto: SiteChatDto) {
    const { scope } = await this.scoped(user);
    if (!managesShop(scope, dto.shopId) || (await this.prisma.shop.count({ where: { id: dto.shopId, companyId: scope.companyId, isActive: true } })) === 0) throw new ForbiddenException('You do not manage this shop');
    const typed = dto.origins.map((one) => one.trim()).filter(Boolean);
    const wrong = typed.find((one) => siteAddress(one) === null);
    if (wrong) throw new BadRequestException(`"${wrong.slice(0, 80)}" is not the address of a website. Write it like https://www.yourshop.in`);
    const origins = [...new Set(typed.map((one) => siteAddress(one)!))];
    if (dto.active && origins.length === 0) throw new BadRequestException('Name the address of your website first: the chat box works nowhere else');
    if (dto.active && this.forms.siteKey() === null) throw new BadRequestException('A chat box can be opened only with spam protection, which is not set up on this server yet');
    return { companyId: scope.companyId, data: { name: dto.name, shopId: dto.shopId, active: dto.active, colour: dto.colour.toLowerCase(), greeting: dto.greeting, consent: dto.consent, origins } };
  }

  async create(user: RequestUser, dto: SiteChatDto) {
    const { companyId, data } = await this.checked(user, dto);
    if ((await this.prisma.crmSiteChat.count({ where: { companyId } })) >= MOST) throw new BadRequestException(`A company can have ${MOST} chat boxes. Change one of them instead.`);
    const { id } = await this.prisma.crmSiteChat.create({ data: { ...data, companyId, publicKey: randomBytes(24).toString('base64url'), createdById: user.id }, select: { id: true } });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_site_chat', entityId: id, metadata: { name: data.name, active: data.active } });
    return { id };
  }

  async update(user: RequestUser, id: string, dto: SiteChatDto) {
    const { where } = await this.scoped(user);
    if (!(await this.prisma.crmSiteChat.findFirst({ where: { ...where, id }, select: { id: true } }))) throw new NotFoundException('Chat box not found');
    const { data } = await this.checked(user, dto);
    await this.prisma.crmSiteChat.update({ where: { id }, data });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_site_chat', entityId: id, metadata: { name: data.name, active: data.active } });
    return { id };
  }
}
