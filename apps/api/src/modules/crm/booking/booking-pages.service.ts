import { randomBytes } from 'node:crypto';
import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuditAction, type Prisma } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { assertCrmShop, managesShop, type CrmScope } from '../access/crm-access';
import { formContentSchema, type FormContent } from '../forms/form-content';
import { PublicFormsService } from '../forms/public-forms.service';
import { LeadsService } from '../leads/leads.service';
import { assertFeature } from '../setup/crm-features';
import { TasksService } from '../tasks/tasks.service';
import type { BookingPageDto } from './booking.dto';

const MOST_PAGES = 50;
const notFound = () => new NotFoundException('Booking page not found');
/** The one tick of the page. With it the mail about the meeting may go to the address they typed. */
const TICK = 'Send me this meeting, and any change to it, by email';
/** The words of a page, kept as the version of a form, so that a tick can be shown with the text the person saw. */
const wordsOf = ({ title, intro }: { title: string; intro: string }): FormContent => formContentSchema.parse({ title, intro, button: 'Book this time', ticks: [{ channel: 'EMAIL', purpose: 'SERVICE', text: TICK }] });

/** The pages where customers book a time (#1176). One's own, or as a manager those of the shop. */
@Injectable()
export class BookingPagesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly leads: LeadsService,
    private readonly tasks: TasksService,
    private readonly doors: PublicFormsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  private where(scope: CrmScope): Prisma.CrmBookingPageWhereInput {
    return { companyId: scope.companyId, ...(scope.company ? {} : { shopId: { in: scope.shopIds }, OR: [{ hostIds: { equals: [scope.userId] } }, { createdById: scope.userId }, { shopId: { in: scope.managedShopIds } }] }) };
  }

  async list(user: RequestUser) {
    const { scope } = await this.open(user);
    const rows = await this.prisma.crmBookingPage.findMany({ where: this.where(scope), orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: MOST_PAGES, include: { shop: { select: { id: true, shopName: true } }, _count: { select: { meetings: true } } } });
    const people = new Map((await this.prisma.user.findMany({ where: { id: { in: rows.flatMap((row) => row.hostIds) } }, select: { id: true, name: true, email: true } })).map((one) => [one.id, one.name ?? one.email]));
    return {
      base: this.config.get<string>('PUBLIC_API_URL')?.trim().replace(/\/$/, '') || null,
      protection: this.doors.siteKey() !== null,
      pages: rows.map(({ shop, hostIds, publicKey, _count, id, title, intro, minutes, gapMinutes, noticeHours, daysAhead, place, link, active }) => ({
        id, title, intro, minutes, gapMinutes, noticeHours, daysAhead, place, link, active, shop: { id: shop.id, name: shop.shopName }, hosts: hostIds.map((one) => ({ id: one, name: people.get(one) ?? 'Somebody who left' })), path: `/api/v1/public/crm/book/${publicKey}`, booked: _count.meetings,
      })),
    };
  }

  async add(user: RequestUser, dto: BookingPageDto) {
    const { scope } = await this.open(user);
    const data = await this.checked(scope, dto);
    if ((await this.prisma.crmBookingPage.count({ where: { companyId: scope.companyId } })) >= MOST_PAGES) throw new BadRequestException(`A company can have ${MOST_PAGES} booking pages. Change one of them instead`);
    const companyId = scope.companyId;
    const id = await this.prisma.$transaction(async (tx) => {
      // Never open itself: its address and its secret doors answer "not open".
      const form = await tx.crmForm.create({
        data: { companyId, shopId: dto.shopId, name: data.title, publicKey: randomBytes(24).toString('base64url'), waCode: `B${randomBytes(6).toString('hex').toUpperCase()}`, sourceKey: 'website', active: false, createdById: user.id, versions: { create: { companyId, version: 1, content: wordsOf(data) as unknown as Prisma.InputJsonValue, createdById: user.id } } },
        select: { id: true },
      });
      return (await tx.crmBookingPage.create({ data: { ...data, companyId, shopId: dto.shopId, formId: form.id, publicKey: randomBytes(24).toString('base64url'), createdById: user.id }, select: { id: true } })).id;
    });
    await this.audit.logTenant(user, { action: AuditAction.CREATE, entityType: 'crm_booking_page', entityId: id, metadata: { title: data.title, active: data.active } });
    return { id };
  }

  async change(user: RequestUser, id: string, dto: BookingPageDto) {
    const { scope } = await this.open(user);
    const before = await this.prisma.crmBookingPage.findFirst({ where: { AND: [this.where(scope), { id }] }, include: { form: { select: { version: true } } } });
    if (!before) throw notFound();
    if (before.shopId !== dto.shopId) throw new BadRequestException('A booking page stays with its shop');
    const data = await this.checked(scope, dto);
    await this.prisma.$transaction(async (tx) => {
      // A version is never rewritten: what somebody agreed to stays readable.
      if (before.title !== data.title || before.intro !== data.intro) {
        const version = before.form.version + 1;
        await tx.crmFormVersion.create({ data: { companyId: scope.companyId, formId: before.formId, version, content: wordsOf(data) as unknown as Prisma.InputJsonValue, createdById: user.id } });
        await tx.crmForm.update({ where: { id: before.formId }, data: { version, name: data.title } });
      }
      await tx.crmBookingPage.update({ where: { id }, data });
    });
    await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'crm_booking_page', entityId: id, metadata: { title: data.title, active: data.active } });
    return { id };
  }

  async remove(user: RequestUser, id: string) {
    const { scope } = await this.open(user);
    const page = await this.prisma.crmBookingPage.findFirst({ where: { AND: [this.where(scope), { id }] }, select: { formId: true, title: true } });
    if (!page) throw notFound();
    if ((await this.prisma.crmSubmission.count({ where: { companyId: scope.companyId, formId: page.formId } })) > 0) throw new BadRequestException('Customers booked on this page. Switch it off instead, so that what they agreed to stays readable');
    await this.prisma.crmForm.delete({ where: { id: page.formId } });
    await this.audit.logTenant(user, { action: AuditAction.DELETE, entityType: 'crm_booking_page', entityId: id, metadata: { title: page.title } });
    return { id };
  }

  // ── inside ────────────────────────────────────────────────────────────────

  private async open(user: RequestUser) {
    if (user.apiKeyId || user.supportSessionId) throw new ForbiddenException('This is not for API keys or support access');
    const opened = await this.leads.open(user);
    assertFeature(opened.setup, 'meetings');
    return opened;
  }

  private async checked(scope: CrmScope, dto: BookingPageDto) {
    assertCrmShop(scope, dto.shopId);
    const hostIds = [...new Set(dto.hostIds)];
    if (hostIds.some((one) => one !== scope.userId) && !managesShop(scope, dto.shopId)) throw new ForbiddenException('Only a manager of the shop gives away the time of others');
    await this.tasks.assertWorksIn(scope.companyId, dto.shopId, ...hostIds);
    if (dto.active && this.doors.siteKey() === null) throw new BadRequestException('A booking page can be opened only with spam protection, which is not set up on this server yet');
    const { title, intro = '', minutes, gapMinutes, noticeHours, daysAhead, place = null, link = null, active } = dto;
    return { title, intro, hostIds, minutes, gapMinutes, noticeHours, daysAhead, place, link, active };
  }
}
