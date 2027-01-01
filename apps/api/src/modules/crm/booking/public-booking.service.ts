import { randomUUID } from 'node:crypto';
import { BadRequestException, HttpException, Injectable, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CrmBookingPage, CrmForm, Prisma } from '@prisma/client';
import { verifyTurnstile } from '../../../common/security/turnstile';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { companyTimeZone } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { formContentSchema, typedEmail, typedPhone, typedText, type FormContent, type Typed } from '../forms/form-content';
import type { PageValues } from '../forms/form-page';
import { IntakeService } from '../forms/intake.service';
import { PublicFormsService } from '../forms/public-forms.service';
import { assignees } from '../leads/lead-assignment';
import { clockText, lockTimeOf, momentText, takenTimes, zoneText } from '../meetings/meeting-store';
import { MeetingsService } from '../meetings/meetings.service';
import { CrmSetupService } from '../setup/crm-setup.service';
import type { BookingView } from './booking-page';
import { bookingDays, bookingSpan, freeTimes, type BookingRule } from './booking-times';

type Tx = Prisma.TransactionClient;
/** `name`: as they wrote it themselves. Without one, nothing is shown: what stands for it elsewhere is their email. */
type Host = { id: string; name: string | null };
type Opened = { page: CrmBookingPage; form: CrmForm; content: FormContent; rule: BookingRule; hosts: Host[]; shop: string };
export type Booked = { title: string; text: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Of one page in an hour, and of one phone number on it in a day. More is not a customer. */
const MOST_AN_HOUR = 30;
const MOST_OF_ONE = 3;
const DAY = 86_400_000;
const notOpen = () => new NotFoundException('This page is not open.');
const firstName = (name: string | null | undefined) => name?.trim().split(/\s+/)[0] || null;
const dayText = (day: string) => new Intl.DateTimeFormat('en-IN', { timeZone: 'UTC', weekday: 'short', day: 'numeric', month: 'short' }).format(new Date(day));

/**
 * What a stranger does on a booking page (#1176). The time is taken in the same transaction that looks whether it is free,
 * under a lock on the people whose time it is, so two customers never get the same one. The lead is made a moment later by
 * the intake of the lead forms, from what is kept here.
 */
@Injectable()
export class PublicBookingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly setups: CrmSetupService,
    private readonly doors: PublicFormsService,
    private readonly intake: IntakeService,
    private readonly meetings: MeetingsService,
    private readonly config: ConfigService,
  ) {}

  private in<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  }

  /** The page with everybody whose time it still gives away. The same answer for one that is closed and one that never was. */
  private async open(publicKey: string): Promise<Opened> {
    const found = publicKey.length > 64 ? null : await TenantContext.runWithSystemAccess(async () => await this.prisma.crmBookingPage.findUnique({ where: { publicKey }, include: { form: true } }));
    if (!found?.active || !(await this.doors.takes(found.companyId, found.shopId, 'booking'))) throw notOpen();
    const { form, ...page } = found;
    return this.in(page.companyId, async () => {
      const { document } = await this.setups.live(page.companyId);
      const able = await assignees(this.prisma, page.companyId, page.shopId);
      const users = await this.prisma.user.findMany({ where: { id: { in: page.hostIds.filter((id) => able.some((one) => one.id === id)) } }, select: { id: true, name: true } });
      const hosts = page.hostIds.flatMap((id) => users.find((one) => one.id === id) ?? []);
      if (!document.features.meetings || hosts.length === 0) throw notOpen();
      const [version, shop] = await Promise.all([
        this.prisma.crmFormVersion.findUniqueOrThrow({ where: { formId_version: { formId: form.id, version: form.version } } }),
        this.prisma.shop.findUniqueOrThrow({ where: { id: page.shopId }, select: { shopName: true, company: { select: { companyName: true } } } }),
      ]);
      const { minutes, gapMinutes, noticeHours, daysAhead } = page;
      return {
        page, form, hosts, content: formContentSchema.parse(version.content),
        rule: { hours: document.workingHours, timeZone: await companyTimeZone(this.prisma, page.companyId), minutes, gapMinutes, noticeHours, daysAhead },
        shop: shop.company && shop.company.companyName !== shop.shopName ? `${shop.company.companyName}, ${shop.shopName}` : shop.shopName,
      };
    });
  }

  /** Who is free at each time of a day. */
  private async freeOn(db: Tx, { page, rule, hosts }: Opened, days: string[], now: Date): Promise<Map<string, Map<string, string[]>>> {
    const { from, to } = bookingSpan(rule, now);
    const taken = await takenTimes(db, page.companyId, hosts.map((one) => one.id), from, to);
    return new Map(days.map((day) => {
      const times = new Map<string, string[]>();
      for (const host of hosts) for (const at of freeTimes(day, rule, taken.get(host.id) ?? [], now)) times.set(at.toISOString(), [...(times.get(at.toISOString()) ?? []), host.id]);
      return [day, new Map([...times].sort(([a], [b]) => a.localeCompare(b)))];
    }));
  }

  private async view(opened: Opened, asked: string | null, more: { values?: PageValues; error?: string; nonce?: string } = {}, now = new Date()): Promise<BookingView> {
    const siteKey = this.doors.siteKey();
    if (!siteKey) throw new ServiceUnavailableException('This page cannot take bookings at the moment.');
    const { page, form, content, rule, hosts, shop } = opened;
    const free = await this.in(page.companyId, () => this.freeOn(this.prisma, opened, bookingDays(rule, now), now));
    const days = [...free].filter(([, times]) => times.size > 0).map(([day]) => ({ day, label: dayText(day) }));
    const day = days.find((one) => one.day === asked)?.day ?? days[0]?.day ?? null;
    return {
      shop, host: page.hostIds.length === 1 ? firstName(hosts[0]!.name) : null, title: content.title, intro: content.intro, minutes: rule.minutes, zone: zoneText(rule.timeZone, now), days, day,
      times: day ? [...free.get(day)!.keys()].map((at) => ({ at, label: clockText(new Date(at), rule.timeZone) })) : [],
      tick: content.ticks[0]!.text, version: form.version, siteKey, ...more, nonce: more.nonce ?? randomUUID(),
    };
  }

  async page(publicKey: string, query: Record<string, unknown>): Promise<BookingView> {
    return this.view(await this.open(publicKey), typedText(query.day, 10));
  }

  async book(publicKey: string, body: Record<string, unknown>): Promise<{ view: BookingView } | { booked: Booked }> {
    const opened = await this.open(publicKey);
    const { page, form, content, rule } = opened;
    const companyId = page.companyId;
    const nonce = typeof body.nonce === 'string' && UUID.test(body.nonce) ? body.nonce : randomUUID();
    const values: PageValues = Object.fromEntries(Object.entries(body).map(([name, value]) => [name, typeof value === 'string' ? value : undefined]));
    const again = async (error: string) => ({ view: await this.view(opened, typedText(body.day, 10), { values, error, nonce }) });
    if (!this.doors.siteKey()) throw new ServiceUnavailableException('This page cannot take bookings at the moment.');
    // A field people do not see: a program that fills every field is told that it went well, and nothing is kept.
    if (typedText(body.website, 100)) return { booked: { title: content.title, text: content.thanks } };
    if (Number(body.v) !== form.version) return again('This page was changed just now. Please check it and send again.');
    try {
      await verifyTurnstile(this.config, typeof body['cf-turnstile-response'] === 'string' ? body['cf-turnstile-response'] : undefined);
    } catch (error) {
      if (error instanceof BadRequestException) return again('Please complete the check that you are a person, then send again.');
      throw error;
    }
    const at = typedText(body.at, 30);
    const [name, phone, email] = [typedText(body.name, 120), typedPhone(body.phone), typedEmail(body.email)];
    if (!at) return again('Please choose a time.');
    if (!name) return again('Please write your name.');
    if (typedText(body.phone, 30) && !phone) return again('Please check the phone number.');
    if (typedText(body.email, 254) && !email) return again('Please check the email address.');
    if (!phone && !email) return again('Please give a phone number or an email address.');
    if (body.tick0 === 'yes' && !email) return again('Please give an email address, or take the tick for the email away.');
    if ((await this.intake.lastHour(form, 'FORM')) >= MOST_AN_HOUR) throw new HttpException('Too many bookings in a short time.', 429);
    const point = phone ? { path: ['phone'], equals: phone } : { path: ['email'], equals: email! };
    const ofOne = await this.in(companyId, () => this.prisma.crmSubmission.count({ where: { companyId, formId: form.id, createdAt: { gte: new Date(Date.now() - DAY) }, externalId: { not: nonce }, data: point } }));
    if (ofOne >= MOST_OF_ONE) return again('You have booked several times today. Please call us for another one.');

    const taken = await this.in(companyId, () => this.take(opened, { at, nonce, typed: { name, phone, email, city: null, message: typedText(body.message, 1000), answers: [], campaign: null, ticks: body.tick0 === 'yes' ? content.ticks : [], textVersion: form.version } }));
    if (!taken) return again('This time was just taken, or it is over. Please choose another one.');
    await this.intake.wake();
    const { timeZone } = rule;
    return { booked: { title: 'Your meeting is booked', text: [`${content.title}, ${opened.shop}`, `${momentText(taken.startsAt, timeZone)} to ${clockText(taken.endsAt, timeZone)} (${zoneText(timeZone, taken.startsAt)})`, taken.host && `With ${taken.host}`, page.place, page.link, '', 'Please write the time down.'].filter((one) => one !== null && one !== undefined).join('\n') } };
  }

  /** Takes the time for this customer. Null when it is not free any more, or never was offered. */
  private async take(opened: Opened, { at, nonce, typed }: { at: string; nonce: string; typed: Typed }): Promise<{ startsAt: Date; endsAt: Date; host: string | null } | null> {
    const { page, form, rule, hosts, content } = opened;
    const companyId = page.companyId;
    const nameOf = (id: string | null) => firstName(hosts.find((one) => one.id === id)?.name);
    return this.prisma.$transaction(async (tx) => {
      await lockTimeOf(tx, hosts.map((one) => one.id));
      // The same page sent twice is one booking.
      const before = await tx.crmSubmission.findUnique({ where: { companyId_formId_via_externalId: { companyId, formId: form.id, via: 'FORM', externalId: nonce } }, select: { id: true } });
      if (before) {
        const kept = await tx.crmMeeting.findUnique({ where: { submissionId: before.id } });
        return kept && { startsAt: kept.startsAt, endsAt: kept.endsAt, host: nameOf(kept.hostId) };
      }
      const now = new Date();
      const offered = await this.freeOn(tx, opened, bookingDays(rule, now), now);
      const able = [...offered.values()].flatMap((times) => times.get(at) ?? []);
      if (able.length === 0) return null;
      // Of several who are free, whoever has the fewest meetings ahead.
      const busy = await tx.crmMeeting.groupBy({ by: ['hostId'], where: { companyId, hostId: { in: able }, state: 'PLANNED', startsAt: { gte: now } }, _count: { _all: true } });
      const ahead = (id: string) => busy.find((one) => one.hostId === id)?._count._all ?? 0;
      const hostId = [...able].sort((a, b) => ahead(a) - ahead(b))[0]!;
      const startsAt = new Date(at);
      const endsAt = new Date(startsAt.getTime() + rule.minutes * 60_000);
      const submissionId = await this.intake.keepIn(tx, form, nonce, { ...typed, answers: [{ question: 'Meeting', answer: momentText(startsAt, rule.timeZone) }] });
      // The title is the shop's own word. What the stranger typed stands in the note, which goes to nobody.
      const meeting = await tx.crmMeeting.create({ data: { companyId, shopId: page.shopId, title: content.title, startsAt, endsAt, place: page.place, link: page.link, note: typed.message, hostId, bookingPageId: page.id, submissionId } });
      await this.meetings.tell(tx, meeting, 'BOOKED', [hostId], null);
      return { startsAt, endsAt, host: nameOf(hostId) };
    }, { timeout: 20_000, maxWait: 10_000 });
  }
}
