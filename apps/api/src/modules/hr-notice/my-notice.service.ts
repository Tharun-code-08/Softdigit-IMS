import { Injectable } from '@nestjs/common';
import { HrNoticeWay, type Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { loadWay } from '../attendance/attendance.loader';
import { checkInRuleOn, isUnder18 } from '../attendance/check-in-rule';
import { MeService, type Headers, type Me } from '../attendance/me.service';
import { notAnEmployee } from '../attendance/punch-refusals';
import { recordHrChange } from '../employees/hr-history';
import type { StartNoticeDto } from '../hr-app/hr-app.dto';
import { formatDay } from '../payroll/pay-lines';
import { BankYes } from './bank-yes.service';
import type { BankAnswer, NoticeAnswer } from './hr-notice.dto';
import type { AnswerNoticeDto, MyNoticeDto } from './my-notice.dto';
import { answerKeyUsed, bankOnPaper, noAnswer, noticeChanged, noticeOff, tooManyAnswers } from './notice-refusals';
import { ABOUT_NOTICE, answerTo, bankAnswer, noticeInForce } from './notice-state';

type Db = Pick<Prisma.TransactionClient, 'hrNotice' | 'hrNoticeAnswer' | 'employee' | 'company'>;
/** Per person, so that nobody fills the table. */
const MOST_A_DAY = 40;

/** The notice for the person who is signed in to the HR app, and their own answers. A check-in is never refused because of it. */
@Injectable()
export class MyNoticeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly bankYes: BankYes,
  ) {}

  /** For the start of the app, without the text. The person must answer only when they check in with the phone. */
  async onStart(companyId: string, employeeId: string, timeZone: string): Promise<StartNoticeDto | null> {
    if (!(await this.flags.isEnabled(companyId, 'hr-notice'))) return null;
    const today = businessDate(new Date(), timeZone);
    const notice = await noticeInForce(this.prisma, companyId, today);
    if (!notice) return null;
    const [answer, { rules, dateOfBirth }] = await Promise.all([answerTo(this.prisma, { companyId, employeeId }, notice.id), loadWay(this.prisma, { companyId, employeeId })]);
    return {
      id: notice.id, version: notice.version,
      mustAnswer: !answer && checkInRuleOn(rules, dateOfBirth, today).way === 'PHONE',
      agreed: answer && answer.reply === 'READ',
    };
  }

  async get(user: RequestUser, headers: Headers): Promise<MyNoticeDto | null> {
    const me = await this.me.get(user, headers);
    await this.assertOn(me);
    return this.show(this.prisma, me, await this.bankYes.isNeeded(me.companyId));
  }

  async answer(user: RequestUser, headers: Headers, body: AnswerNoticeDto): Promise<MyNoticeDto | null> {
    if (!body.answer && !body.bank) throw noAnswer();
    const me = await this.me.get(user, headers);
    await this.assertOn(me);
    const asksBank = await this.bankYes.isNeeded(me.companyId);
    return this.prisma.$transaction(async (tx) => {
      // One answer of a person at a time, so that one key is kept once.
      if ((await lockEmployee(tx, me.companyId, me.employeeId))?.userId !== me.userId) throw notAnEmployee();
      if (!(await this.isKnown(tx, me, body))) await this.keep(tx, user, me, body);
      return this.show(tx, me, asksBank);
    });
  }

  private async assertOn({ companyId }: Me) {
    if (!(await this.flags.isEnabled(companyId, 'hr-notice'))) throw noticeOff();
  }

  /** Sent before, as after an answer that was lost. Throws when it was another one. */
  private async isKnown(tx: Db, { companyId, employeeId }: Me, body: AnswerNoticeDto): Promise<boolean> {
    const known = await tx.hrNoticeAnswer.findMany({ where: { companyId, employeeId, key: body.key } });
    if (!known.length) return false;
    const same = known.every(({ noticeId, language }) => noticeId === body.noticeId && language === body.language) && known.map(({ reply }) => reply).sort().join() === repliesOf(body).sort().join();
    if (!same) throw answerKeyUsed();
    return true;
  }

  private async keep(tx: Prisma.TransactionClient, user: RequestUser, me: Me, body: AnswerNoticeDto) {
    const { companyId, employeeId, timeZone } = me;
    const answeredAt = new Date();
    const day = businessDate(answeredAt, timeZone);
    const notice = await noticeInForce(tx, companyId, day);
    if (notice?.id !== body.noticeId) throw noticeChanged();
    if (body.bank && (await this.isMinor(tx, me, day))) throw bankOnPaper();
    if ((await tx.hrNoticeAnswer.count({ where: { companyId, employeeId, way: HrNoticeWay.APP, day } })) >= MOST_A_DAY) throw tooManyAnswers();

    const before = await bankAnswer(tx, me, notice.bankVersion);
    const { noticeId, language, key } = body;
    await tx.hrNoticeAnswer.createMany({ data: repliesOf(body).map((reply) => ({ companyId, employeeId, noticeId, language, key, reply, way: HrNoticeWay.APP, day, answeredAt, userId: user.id })) });
    if (body.bank === 'NO' && before?.reply === 'BANK_YES') {
      await recordHrChange(tx, user, { action: 'BANK_YES_ENDED', employeeId, changes: [{ field: 'version', from: null, to: String(notice.version) }] });
    }
  }

  /** `asksBank`: a bank account still needs the yes of the person. */
  private async show(db: Db, me: Me, asksBank: boolean): Promise<MyNoticeDto | null> {
    const { companyId, employeeId, timeZone } = me;
    const today = businessDate(new Date(), timeZone);
    const notice = await noticeInForce(db, companyId, today);
    if (!notice) return null;
    const [answer, bank, older, isMinor, { companyName }] = [
      await answerTo(db, { companyId, employeeId }, notice.id),
      await bankAnswer(db, { companyId, employeeId }, notice.bankVersion),
      await db.hrNoticeAnswer.count({ where: { companyId, employeeId, noticeId: { not: notice.id }, reply: { in: ABOUT_NOTICE } } }),
      await this.isMinor(db, me, today),
      await db.company.findUniqueOrThrow({ where: { id: companyId }, select: { companyName: true } }),
    ];
    const inLanguage = (language: 'EN' | 'TA', text: string, bankText: string | null) => ({ language, text, bankText: asksBank && !isMinor ? bankText : null });
    return {
      id: notice.id, version: notice.version, from: formatDay(notice.validFrom), changed: older > 0, company: companyName,
      contact: { name: notice.contactName, reach: notice.contactReach },
      texts: [inLanguage('EN', notice.text, notice.bankText), ...(notice.textTamil ? [inLanguage('TA', notice.textTamil, notice.bankTextTamil)] : [])],
      answer: answer && { value: answer.reply as NoticeAnswer, at: formatDay(answer.day) },
      bank: bank && { value: bank.reply.slice('BANK_'.length) as BankAnswer, at: formatDay(bank.day) },
    };
  }

  /** A parent signs for the bank account on paper. */
  private async isMinor(db: Db, { companyId, employeeId }: Me, day: Date): Promise<boolean> {
    const employee = await db.employee.findFirst({ where: { id: employeeId, companyId }, select: { dateOfBirth: true } });
    return isUnder18(employee?.dateOfBirth ?? null, day);
  }
}

const repliesOf = ({ answer, bank }: AnswerNoticeDto) => [...(answer ? [answer] : []), ...(bank ? [`BANK_${bank}` as const] : [])];
