import { Injectable } from '@nestjs/common';
import { AuditAction, HrNoticeWay, Prisma } from '@prisma/client';
import { isPayHiddenFrom } from '../../common/auth/hidden-pay';
import { HrOffice } from '../../common/auth/hr-office.service';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { buildMeta, clampTake } from '../../common/utils/pagination';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { SECRET_FIELDS } from '../employees/employee-secrets';
import { recordHrChange, type NoticeAction } from '../employees/hr-history';
import { lockHrSetup } from '../hr-setup/hr-setup-changes';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { BankAnswer, ListNoticePeopleDto, NoticeAnswer, NoticePeopleState, NoticePersonDto, SignedOnPaperDto } from './hr-notice.dto';
import { noSuchEmployee, nothingSigned, noticeNotFound, signedTooEarly, signedTooLate } from './notice-refusals';
import { answerTo, bankAnswer, isPublished, noticeInForce, type PublishedNotice } from './notice-state';

type Tx = Prisma.TransactionClient;
type Person = { id: string; name: string };
export type StillOpen = { notice: PublishedNotice | null; unread: Person[]; notAgreed: Person[]; withoutYes: Person[]; accountAfterNo: Person[] };
type PersonRow = { id: string; name: string; shop: string | null; answer: NoticeAnswer | null; version: number | null; day: Date | null; answeredAt: Date | null; how: HrNoticeWay | null; bank: BankAnswer | null; hasAccount: boolean; payHiddenAt: Date | null };

/** The conditions of each answer. NO_BANK_YES is somebody who was never asked or never answered. */
const STATE: Record<NoticePeopleState, Prisma.Sql> = {
  NOT_YET: Prisma.sql`last.current_reply IS NULL`,
  READ: Prisma.sql`last.current_reply = 'READ'`,
  NOT_AGREED: Prisma.sql`last.current_reply = 'NOT_AGREED'`,
  NO_BANK_YES: Prisma.sql`bank.reply IS NULL`,
  BANK_NO: Prisma.sql`bank.reply = 'BANK_NO'`,
};

/** Who has read the notice, and what was signed on paper. "Read" is what a person said; it is never called consent. */
@Injectable()
export class NoticePeopleService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** One line for each working person, by name. */
  async list(user: RequestUser, { state, shopId, search, cursor, take }: ListNoticePeopleDto) {
    const companyId = requireCompanyId(user);
    const notice = await noticeInForce(this.prisma, companyId, await companyToday(this.prisma, companyId));
    const limit = clampTake(take);
    const rows = await this.rows(companyId, notice, Prisma.sql`
      e.is_active AND e.status <> 'EXITED'
      ${state ? Prisma.sql`AND ${STATE[state]}` : Prisma.empty}
      ${shopId ? Prisma.sql`AND e.shop_id = ${shopId}::uuid` : Prisma.empty}
      ${search ? Prisma.sql`AND e.name ILIKE ${`%${search.replace(/[\\%_]/g, '\\$&')}%`}` : Prisma.empty}
      ${cursor ? Prisma.sql`AND (e.name, e.id) > (SELECT name, id FROM employees WHERE id = ${cursor}::uuid AND company_id = ${companyId}::uuid)` : Prisma.empty}
      ORDER BY e.name, e.id LIMIT ${limit + 1}`);
    const { items, meta } = buildMeta(rows, limit);
    return { data: items.map((row) => shown(user, row)), meta };
  }

  /**
   * The version in force, and the working people whose answer is still open. Nobody is asked before there is one.
   * `accountAfterNo` is the part of `withoutYes` that said no: they were asked, and the account is still here.
   */
  async stillOpen(user: RequestUser): Promise<StillOpen> {
    const companyId = requireCompanyId(user);
    const notice = await noticeInForce(this.prisma, companyId, await companyToday(this.prisma, companyId));
    if (!notice) return { notice, unread: [], notAgreed: [], withoutYes: [], accountAfterNo: [] };
    const people = (await this.rows(companyId, notice, Prisma.sql`e.is_active AND e.status <> 'EXITED' ORDER BY e.name, e.id`)).map((row) => shown(user, row));
    const those = (isOpen: (person: NoticePersonDto) => boolean) => people.filter(isOpen).map(({ employeeId, name }) => ({ id: employeeId, name }));
    return {
      notice,
      unread: those(({ answer }) => answer === null),
      notAgreed: those(({ answer }) => answer === 'NOT_AGREED'),
      withoutYes: those(({ hasAccount, bank }) => hasAccount && bank !== 'YES'),
      accountAfterNo: those(({ hasAccount, bank }) => hasAccount && bank === 'NO'),
    };
  }

  /** The working people who do not agree to the version in force, and since when. */
  async notAgreed(companyId: string): Promise<{ employeeId: string; since: Date }[]> {
    const notice = await noticeInForce(this.prisma, companyId, await companyToday(this.prisma, companyId));
    if (!notice) return [];
    const rows = await this.rows(companyId, notice, Prisma.sql`e.is_active AND e.status <> 'EXITED' AND ${STATE.NOT_AGREED}`);
    return rows.map(({ id, answeredAt }) => ({ employeeId: id, since: answeredAt! }));
  }

  /** The line of one employee, also of somebody who has left. */
  async person(user: RequestUser, employeeId: string): Promise<NoticePersonDto> {
    const companyId = requireCompanyId(user);
    const notice = await noticeInForce(this.prisma, companyId, await companyToday(this.prisma, companyId));
    const [row] = await this.rows(companyId, notice, Prisma.sql`e.id = ${employeeId}::uuid`);
    if (!row) throw noSuchEmployee();
    return shown(user, row);
  }

  /** What somebody signed. It counts like an answer in the app, for the version that was signed and its bank text. */
  async signed(user: RequestUser, { employeeId, noticeId, notice: hasRead, bank, signedOn }: SignedOnPaperDto): Promise<NoticePersonDto> {
    const companyId = requireCompanyId(user);
    const office = await this.hrOffice.rulesFor(user);
    office.assertMayChangePeople();
    if (!hasRead && !bank) throw nothingSigned();
    const events = await this.prisma.$transaction(async (tx) => {
      // The same lock as for taking a version back, which nobody may have signed.
      await lockHrSetup(tx, companyId, 'notice');
      const employee = await lockEmployee(tx, companyId, employeeId);
      if (!employee) throw noSuchEmployee();
      office.assertNotOwn(employee);
      const notice = await tx.hrNotice.findFirst({ where: { id: noticeId, companyId } });
      if (!notice || !isPublished(notice)) throw noticeNotFound();
      const [today, timeZone, day] = [await companyToday(tx, companyId), await companyTimeZone(tx, companyId), parseDay(signedOn)];
      const published = businessDate(notice.publishedAt, timeZone);
      if (day < published) throw signedTooEarly(notice.version, inWords(published));
      if (day > today) throw signedTooLate();
      return this.keep(tx, user, { companyId, employeeId }, notice, { hasRead, bank, day });
    });
    if (events.length) {
      await this.audit.logTenant(user, { action: AuditAction.UPDATE, entityType: 'HR_NOTICE_ANSWER', entityId: employeeId, newValues: { events, noticeId, notice: hasRead, bank, signedOn } });
    }
    return this.person(user, employeeId);
  }

  /** The same paper entered twice is kept once. Answers what the history says. */
  private async keep(tx: Tx, user: RequestUser, who: { companyId: string; employeeId: string }, notice: PublishedNotice, paper: { hasRead: boolean; bank: BankAnswer | null; day: Date }): Promise<string[]> {
    const [lastAnswer, lastBank] = [await answerTo(tx, who, notice.id), await bankAnswer(tx, who, notice.bankVersion)];
    const isKnown = (last: typeof lastAnswer, reply: string) =>
      last?.reply === reply && last.way === HrNoticeWay.PAPER && last.noticeId === notice.id && last.day.getTime() === paper.day.getTime();
    const bankReply = paper.bank && (`BANK_${paper.bank}` as const);
    const replies = [
      ...(paper.hasRead && !isKnown(lastAnswer, 'READ') ? (['READ'] as const) : []),
      ...(bankReply && !isKnown(lastBank, bankReply) ? [bankReply] : []),
    ];
    if (!replies.length) return [];
    const answeredAt = new Date();
    await tx.hrNoticeAnswer.createMany({ data: replies.map((reply) => ({ ...who, noticeId: notice.id, reply, way: HrNoticeWay.PAPER, day: paper.day, answeredAt, userId: user.id })) });

    const ended = lastBank?.reply === 'BANK_YES' && (await bankAnswer(tx, who, notice.bankVersion))?.reply === 'BANK_NO';
    const actions: NoticeAction[] = [
      ...(replies.includes('READ') ? (['NOTICE_ON_PAPER'] as const) : []),
      ...(replies.includes('BANK_YES') ? (['BANK_YES_ON_PAPER'] as const) : []),
      ...(ended ? (['BANK_YES_ENDED'] as const) : []),
    ];
    const changes = [{ field: 'version', from: null, to: String(notice.version) }, { field: 'signedOn', from: null, to: formatDay(paper.day) }];
    for (const action of actions) await recordHrChange(tx, user, { action, employeeId: who.employeeId, changes });
    return actions.length ? actions : ['BANK_NO_ON_PAPER'];
  }

  /** The answer to the version in force, or else the last one to any version; and the answer to the present bank text. */
  private rows(companyId: string, notice: PublishedNotice | null, where: Prisma.Sql): Promise<PersonRow[]> {
    return this.prisma.$queryRaw<PersonRow[]>`
      SELECT e.id, e.name, s.shop_name AS shop, last.current_reply::text AS answer, last.version, last.day, last.answered_at AS "answeredAt", last.way::text AS how, substr(bank.reply::text, 6) AS bank, e.pay_hidden_at AS "payHiddenAt",
        (COALESCE(e.bank_account_name, '') || COALESCE(e.bank_account_number, '') || COALESCE(e.bank_ifsc, '') || COALESCE(e.upi_id, '') <> ''
          OR EXISTS (SELECT 1 FROM employee_secrets x WHERE x.employee_id = e.id AND x.company_id = e.company_id AND x.kind::text = ${SECRET_FIELDS.bankAccountNumber})
          OR EXISTS (SELECT 1 FROM hr_bank_accounts b WHERE b.employee_id = e.id AND b.company_id = e.company_id AND NOT b.applied AND COALESCE(b.holder, b.ifsc, b.ciphertext, b.upi_id) IS NOT NULL)) AS "hasAccount"
      FROM employees e
      LEFT JOIN shops s ON s.id = e.shop_id
      LEFT JOIN LATERAL (
        SELECT CASE WHEN a.notice_id = ${notice?.id ?? null}::uuid THEN a.reply END AS current_reply, n.version, a.day, a.answered_at, a.way
        FROM hr_notice_answers a JOIN hr_notices n ON n.id = a.notice_id
        WHERE a.employee_id = e.id AND a.company_id = e.company_id AND a.reply IN ('READ', 'NOT_AGREED')
        ORDER BY (a.notice_id = ${notice?.id ?? null}::uuid) DESC NULLS LAST, a.day DESC, a.answered_at DESC, a.id DESC LIMIT 1
      ) last ON true
      LEFT JOIN LATERAL (
        SELECT a.reply
        FROM hr_notice_answers a JOIN hr_notices n ON n.id = a.notice_id
        WHERE a.employee_id = e.id AND a.company_id = e.company_id AND a.reply IN ('BANK_YES', 'BANK_NO') AND n.bank_version = ${notice?.bankVersion ?? null}::int
        ORDER BY a.day DESC, a.answered_at DESC, a.id DESC LIMIT 1
      ) bank ON true
      WHERE e.company_id = ${companyId}::uuid AND ${where}`;
  }
}

/** 1 November 2026 */
const inWords = (day: Date) => day.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const shown = (user: RequestUser, { id, name, shop, answer, version, day, how, bank, hasAccount, payHiddenAt }: PersonRow): NoticePersonDto => ({
  employeeId: id, name, shop, answer, version, at: day && formatDay(day), how, bank, hasAccount: hasAccount && !isPayHiddenFrom(user, { payHiddenAt }),
});
