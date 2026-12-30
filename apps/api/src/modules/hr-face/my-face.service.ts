import { Injectable, Logger } from '@nestjs/common';
import { type HrFace, Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import { inDrawingTurn } from '../../common/private-files/file-turns';
import { Turns } from '../../common/private-files/turns';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate, startOfDayIn } from '../../common/utils/business-date';
import { PrismaService } from '../../prisma/prisma.service';
import { checkInRuleOn, isUnder18 } from '../attendance/check-in-rule';
import { MeService, type Headers, type Me } from '../attendance/me.service';
import { drawAgain } from '../attendance/punch-photo';
import { badPhoto, notAnEmployee } from '../attendance/punch-refusals';
import { recordHrChange } from '../employees/hr-history';
import { shareMonths } from '../hr-setup/month-lock';
import { versionOn } from '../hr-setup/shift-times';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { FaceGateway, FaceServiceAway, type PhoneSession } from './face-gateway';
import { COMPARE_LIMITS, FaceMemory, SESSION_LIMITS } from './face-memory.service';
import { FacePictures, photoHash, stepsOf } from './face-pictures.service';
import { consentNeeded, faceOff, serviceAway, sessionNotFound, tooManyFaceChecks } from './face-refusals';
import { type CheckResult, lastAnswer, refusalStands } from './face-rules';
import { FaceStates, type MyFace } from './face-state.service';

export type SessionResult = { result: 'REGISTERED' | 'NOT_LIVE' | 'NOT_FINISHED'; face: MyFace | null };

type Tx = Prisma.TransactionClient;
type Step = Prisma.HrFaceStepGetPayload<object>;
const WITH_SHOPS = { shops: { select: { shopId: true } } } satisfies Prisma.HrPersonCheckInRuleInclude;
const PHONE_AT_HOME = { way: 'PHONE', outside: false, shops: [] as { shopId: string }[] } as const;
/** Every answer is a row. A no is always taken. */
const MOST_YES_A_DAY = 20;
const DAY_MS = 24 * 3600_000;
const REFUSED = 'Does not want the face check';
const AGREED = 'Agreed to the face check';

/** The face check of the person who is signed in to the HR app: their yes or no, the registration, and a look before a check-in. */
@Injectable()
export class MyFaceService {
  private readonly logger = new Logger(MyFaceService.name);
  /** By the employee: the result of one session is fetched once at a time. */
  private readonly turns = new Turns();

  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
    private readonly states: FaceStates,
    private readonly pictures: FacePictures,
    private readonly gateway: FaceGateway,
    private readonly memory: FaceMemory,
  ) {}

  /** A no is taken at any time, also while the face check is off: then only the picture goes. */
  async consent(user: RequestUser, headers: Headers, { agreed, notice }: { agreed: boolean; notice: string }): Promise<MyFace | null> {
    const me = await this.me.get(user, headers);
    if (agreed && !(await this.states.of(me))) throw faceOff();
    const from = await this.states.from(me);
    const dropped = await this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, me.companyId);
      if ((await lockEmployee(tx, me.companyId, me.employeeId))?.userId !== me.userId) throw notAnEmployee();
      const last = lastAnswer(await stepsOf(tx, me));
      const kind = agreed ? 'AGREED' : 'REFUSED';
      const lines = await tx.hrPersonCheckInRule.findMany({ where: { companyId: me.companyId, employeeId: me.employeeId }, select: { id: true, validFrom: true } });
      const setRule = last?.kind === 'REFUSED' && refusalStands(lines, last, businessDate(new Date(), me.timeZone)) ? last.ruleId : null;
      // The same answer once more, as after an answer that was lost.
      if (last?.kind === kind && last.notice === notice && (agreed || setRule || !from)) return [];
      if (agreed) {
        await this.assertNotTooMany(tx, me);
        if (last?.kind === 'REFUSED') await this.takeRuleBack(tx, user, me, last);
      }
      const ruleId = agreed ? null : (setRule ?? (from && (await this.letHrMark(tx, user, me, from))));
      await tx.hrFaceStep.create({ data: { companyId: me.companyId, employeeId: me.employeeId, kind, notice, at: new Date(), byId: me.userId, ruleId } });
      return agreed ? [] : this.pictures.drop(tx, me);
    }, { maxWait: 20_000, timeout: 20_000 });
    await this.pictures.removeAll(dropped);
    return this.states.of(me);
  }

  private async assertNotTooMany(tx: Tx, { companyId, employeeId }: Me): Promise<void> {
    const since = new Date(Date.now() - DAY_MS);
    if ((await tx.hrFaceStep.count({ where: { companyId, employeeId, kind: 'AGREED', at: { gte: since } } })) >= MOST_YES_A_DAY) throw tooManyFaceChecks(DAY_MS / 1000);
  }

  /**
   * HR marks the days of whoever refuses: from today, or from the day the face check begins. A day on which they have checked in, or
   * for which HR has set a way already, stays as it is. Null when HR marks them anyway, or no check-in is needed.
   */
  private async letHrMark(tx: Tx, user: RequestUser, { companyId, employeeId, timeZone }: Me, begins: Date): Promise<string | null> {
    const who = { companyId, employeeId };
    const today = businessDate(new Date(), timeZone);
    const lines = await tx.hrPersonCheckInRule.findMany({ where: who });
    const { dateOfBirth } = await tx.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { dateOfBirth: true } });
    const cameToday = (await tx.hrPunch.count({ where: { ...who, time: { gte: startOfDayIn(formatDay(today), timeZone) } } })) > 0;
    let validFrom = begins > today ? begins : cameToday ? dayAfter(today) : today;
    const taken = new Set(lines.map((line) => line.validFrom.getTime()));
    while (taken.has(validFrom.getTime())) validFrom = dayAfter(validFrom);
    const { way } = checkInRuleOn(lines.map((line) => ({ ...line, shopIds: [] })), null, validFrom);
    if (way !== 'PHONE' || isUnder18(dateOfBirth, validFrom)) return null;
    const { id } = await tx.hrPersonCheckInRule.create({ data: { ...who, validFrom, way: 'HR_MARKS', outside: false, reason: REFUSED } });
    await recordHrChange(tx, user, { action: 'CHECK_IN_RULE_SET', employeeId, reason: REFUSED, changes: [{ field: 'way', from: 'PHONE', to: 'HR_MARKS' }, { field: 'from', from: null, to: formatDay(validFrom) }] });
    return id;
  }

  /** After a yes they check in as before the no. Not when HR has set another way since. */
  private async takeRuleBack(tx: Tx, user: RequestUser, { companyId, employeeId, timeZone }: Me, { ruleId }: Step): Promise<void> {
    const today = businessDate(new Date(), timeZone);
    const lines = await tx.hrPersonCheckInRule.findMany({ where: { companyId, employeeId }, include: WITH_SHOPS });
    const rule = lines.find(({ id }) => id === ruleId);
    if (!rule || rule.way !== 'HR_MARKS') return;
    const before = versionOn(lines.filter((line) => line !== rule), rule.validFrom) ?? PHONE_AT_HOME;
    if (rule.validFrom >= today) {
      await tx.hrPersonCheckInRule.delete({ where: { id: rule.id } });
      await recordHrChange(tx, user, { action: 'CHECK_IN_RULE_TAKEN_BACK', employeeId, changes: [{ field: 'way', from: 'HR_MARKS', to: before.way }, { field: 'from', from: formatDay(rule.validFrom), to: null }] });
      return;
    }
    if (versionOn(lines, today) !== rule) return;
    const shops = before.shops.map(({ shopId }) => ({ shopId, companyId }));
    await tx.hrPersonCheckInRule.create({ data: { companyId, employeeId, validFrom: today, way: before.way, outside: before.outside, reason: AGREED, shops: { create: shops } } });
    await recordHrChange(tx, user, { action: 'CHECK_IN_RULE_SET', employeeId, reason: AGREED, changes: [{ field: 'way', from: 'HR_MARKS', to: before.way }, { field: 'from', from: null, to: formatDay(today) }] });
  }

  async session(user: RequestUser, headers: Headers): Promise<PhoneSession> {
    const me = await this.agreed(user, headers);
    return orAway(async () => {
      await this.memory.count(me, SESSION_LIMITS);
      const session = await this.gateway.start();
      await this.memory.keepSession(session.sessionId, me);
      return session;
    }, this.logger);
  }

  /** What Amazon says about the session. The word of the phone is never asked for. */
  async result(user: RequestUser, headers: Headers, sessionId: string): Promise<SessionResult> {
    const me = await this.agreed(user, headers);
    const result = await this.turns.take(me.employeeId, () => orAway(async () => {
      const session = await this.memory.session(sessionId, me);
      if (!session) throw sessionNotFound();
      if (session.isDone) return 'REGISTERED';
      const found = await this.gateway.result(sessionId);
      if (found.state !== 'LIVE') return found.state;
      await this.pictures.register(me, found.image);
      // Without it the same session would only be registered once more.
      await this.memory.keepSession(sessionId, me, true).catch(() => undefined);
      return 'REGISTERED';
    }, this.logger));
    return { result, face: await this.states.of(me) };
  }

  /** Before the check-in is sent. It decides nothing. */
  async compare(user: RequestUser, headers: Headers, photo: Buffer | undefined): Promise<{ match: CheckResult }> {
    const me = await this.me.get(user, headers);
    if (!(await this.states.of(me))) throw faceOff();
    if (!photo) throw badPhoto();
    try {
      await this.memory.count(me, COMPARE_LIMITS);
      const face: HrFace | null = await this.pictures.of(me);
      if (!face) return { match: 'NOT_CHECKED' };
      const drawn = await inDrawingTurn(() => drawAgain(photo));
      return { match: await this.pictures.compare(face, drawn, photoHash(photo)) };
    } catch (error) {
      if (isRefusal(error)) throw error;
      this.note(error);
      return { match: 'NOT_CHECKED' };
    }
  }

  private async agreed(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.me.get(user, headers);
    if (!(await this.states.of(me))) throw faceOff();
    if (lastAnswer(await stepsOf(this.prisma, me))?.kind !== 'AGREED') throw consentNeeded();
    return me;
  }

  private note(error: unknown): void {
    if (!(error instanceof FaceServiceAway)) this.logger.warn(`A photo was not compared: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}

const isRefusal = (error: unknown): boolean => typeof (error as { getStatus?: unknown } | null)?.getStatus === 'function';

/** Whatever breaks on the way looks the same to the app: it tries again later. */
async function orAway<T>(work: () => Promise<T>, logger: Logger): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (isRefusal(error)) throw error;
    if (!(error instanceof FaceServiceAway)) logger.error(`The face check broke off: ${error instanceof Error ? error.name : 'unknown'}`);
    throw serviceAway();
  }
}
