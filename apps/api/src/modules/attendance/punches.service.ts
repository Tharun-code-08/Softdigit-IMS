import { Injectable } from '@nestjs/common';
import { type HrPunchPoint, Prisma, StaffPhoneState, type HrPunch } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate, startOfDayIn } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FaceStates } from '../hr-face/face-state.service';
import { ruleOn, type RuleValues } from '../hr-settings/company-rules';
import { shopOn } from '../hr-setup/roster-day';
import { dayAfter, formatDay } from '../payroll/pay-lines';
import { loadPerson, loadPunches, loadWay, type Came, type PersonFacts } from './attendance.loader';
import { allowedShopIds, checkInRuleOn } from './check-in-rule';
import { momentAfter } from './day-changes';
import { attendanceDays } from './day-result';
import { MeService, type Headers, type Me } from './me.service';
import { judgeArrival, readPhoneTime, tapTime, type Arrival, type PunchFacts } from './punch';
import { punchesByDay, workDays, type WorkDay } from './punch-days';
import { attendanceNotStarted, attendanceOff, keyUsed, notAnEmployee, notWorkingThen, tooMany, tooOld } from './punch-refusals';
import type { PunchAnswerDto, PunchBodyDto } from './punches.dto';

const DAY_MS = 24 * 3600_000;
/** Per person, by the day they arrive: what is too much today can be sent tomorrow. */
const MOST_A_DAY = 60;
/**
 * A check-in belongs to a day at most two days from its tap, and each day is worked out from two more on either side.
 */
const DAYS_AROUND = 4;

type Stored = HrPunch & { point: HrPunchPoint | null };
/** `days`: the days around the tap. */
type Around = { from: Date; to: Date; person: PersonFacts; days: WorkDay[] };

/** Takes the check-ins of the HR app. What is stored never changes afterwards, but for the marks of the face check; what a day makes of it is worked out on reading. */
@Injectable()
export class PunchesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly faces: FaceStates,
  ) {}

  /** The order of the refusals matters: see punch-refusals.ts. */
  async receive(user: RequestUser, headers: Headers, body: PunchBodyDto): Promise<PunchAnswerDto> {
    // Before anything that can wait: the time of the tap is counted back from here.
    const receivedAt = new Date();
    const time = tapTime({ ...body, phoneTime: readPhoneTime(body.phoneTime)! }, receivedAt);
    const who = await this.me.find(user, headers);
    // TOO_OLD before everything that can last: otherwise the phone would send such a check-in for ever.
    if (!who) throw time === 'TOO_OLD' ? tooOld() : notAnEmployee();

    const known = await this.known(this.prisma, who, body);
    if (known) return this.answer(who, known, await this.around(who, known.time), receivedAt);
    if (time === 'TOO_OLD') throw tooOld();
    if (!(await this.flags.isEnabled(who.companyId, 'hr-attendance'))) throw attendanceOff();

    const around = await this.around(who, time);
    await this.assertOpen(who, around, body.kind, time, receivedAt);
    const faceRule = ruleOn(around.person.settings, 'FACE_CHECK', businessDate(time, who.timeZone));
    const isFaceAsked = faceRule !== 'OFF' && (await this.faces.isOn(who.companyId));
    const stored = await this.store(who, body, around, { time, arrived: receivedAt, faceRule: isFaceAsked ? faceRule : 'OFF' });
    return this.answer(who, stored, around, receivedAt);
  }

  /** The check-in with this key. Throws when it was another one. */
  private async known(db: Pick<Prisma.TransactionClient, 'hrPunch'>, { companyId, employeeId }: Me, body: PunchBodyDto): Promise<Stored | null> {
    const stored = await db.hrPunch.findFirst({ where: { companyId, employeeId, key: body.key }, include: { point: true } });
    if (stored && !isSameTap(stored, body)) throw keyUsed();
    return stored;
  }

  private async around(who: Me, time: Date): Promise<Around> {
    const day = businessDate(time, who.timeZone).getTime();
    const [from, to] = [new Date(day - DAYS_AROUND * DAY_MS), new Date(day + DAYS_AROUND * DAY_MS)];
    const person = await loadPerson(this.prisma, who, from, to);
    if (!person) throw notAnEmployee();
    return { from, to, person, days: workDays(person, from, to) };
  }

  /** By the day the check-in belongs to: the night shift of somebody's last day ends on the morning after it. */
  private async assertOpen(who: Me, { from, to, days }: Around, kind: 'IN' | 'OUT', time: Date, receivedAt: Date) {
    const { punches, corrections } = await loadPunches(this.prisma, who, from, to, who.timeZone);
    const day = dayOf('new', days, { punches: [...punches, arriving('new', kind, time, receivedAt)], corrections }, who.timeZone);
    if (day.kind === 'NOT_WORKING') throw notWorkingThen();
    if (!day.attendance) throw attendanceNotStarted();
  }

  /** One check-in of a person at a time, so that one key gives one check-in and nobody gets past the most of a day. */
  private store(who: Me, body: PunchBodyDto, { from, to, person }: Around, { time, arrived, faceRule }: { time: Date; arrived: Date; faceRule: RuleValues['FACE_CHECK'] }): Promise<Stored> {
    const { companyId, employeeId, userId, deviceId, timeZone } = who;
    return this.prisma.$transaction(async (tx) => {
      if ((await lockEmployee(tx, companyId, employeeId))?.userId !== userId) throw notAnEmployee();
      // The same tap sent twice at once: the other one was faster.
      const known = await this.known(tx, who, body);
      if (known) return known;

      // What HR changed while this one waited for the lock was changed without it, so it has to look newer than that.
      const receivedAt = momentAfter(await loadPunches(tx, who, from, to, timeZone), arrived);
      const today = businessDate(receivedAt, timeZone);
      const [first, next] = [today, dayAfter(today)].map((day) => startOfDayIn(formatDay(day), timeZone));
      if ((await tx.hrPunch.count({ where: { companyId, employeeId, receivedAt: { gte: first, lt: next } } })) >= MOST_A_DAY) throw tooMany();

      // Both read here: nobody can approve the phone now, and no location is kept once HR marks the days.
      const phone = await tx.staffPhone.findUnique({ where: { companyId_employeeId_deviceId: { companyId, employeeId, deviceId } }, select: { state: true } });
      const arrival = arrivalOf(body, { ...person, ...(await loadWay(tx, who)) }, businessDate(time, timeZone), phone?.state !== StaffPhoneState.APPROVED);
      const { shop, ...judged } = judgeArrival(arrival);
      if (faceRule !== 'OFF' && arrival.way === 'PHONE' && (await this.faces.isMissing(tx, who, { tap: body.timeSure ? time : null, tapped: businessDate(time, timeZone), today }))) {
        judged.marks.push('FACE_NOT_REGISTERED');
        judged.refused ||= faceRule === 'HOLD';
      }
      const hrMarks = arrival.way === 'HR_MARKS';
      const { key, kind, secondsAgo, timeSure, phoneTime, noLocation, location, photo } = body;
      return tx.hrPunch.create({
        data: {
          companyId, employeeId, key, kind, secondsAgo, timeSure, phoneTime, noLocation, deviceId, time, receivedAt, ...judged, shopId: shop?.id,
          photo: !photo ? 'NONE' : hrMarks ? 'NOT_KEPT' : 'WAITING',
          ...(location && !hrMarks && { point: { create: { companyId, receivedAt, ...location } } }),
        },
        include: { point: true },
      });
    }, { maxWait: 20_000, timeout: 20_000 });
  }

  /** The check-in with the day it belongs to, as they are now. */
  private async answer(who: Me, { id }: Stored, { from, to, days }: Around, now: Date): Promise<PunchAnswerDto> {
    const came = await loadPunches(this.prisma, who, from, to, who.timeZone);
    const { date } = dayOf(id, days, came, who.timeZone);
    const [day] = attendanceDays({ days, ...came }, { from: date, to: date, now, timeZone: who.timeZone, forHr: false });
    return { punch: day.punches.find((punch) => punch.id === id)!, day };
  }
}

/** The day a check-in belongs to. */
function dayOf(id: string, days: WorkDay[], came: Pick<Came, 'punches' | 'corrections'>, timeZone: string): WorkDay {
  const [date] = [...punchesByDay(days, came, timeZone)].find(([, ofDay]) => ofDay.some((punch) => punch.id === id))!;
  return days.find((day) => day.date === date)!;
}

/** A check-in that is not stored yet, to find its day. */
const arriving = (id: string, kind: 'IN' | 'OUT', time: Date, receivedAt: Date): PunchFacts =>
  ({ id, kind, time, receivedAt, refused: false, marks: [], phoneApproved: false, photo: 'NONE', decision: null, earlier: [], place: 'UNKNOWN', shop: null, distance: null });

/** What judges a check-in: the rule, the age and the home shop of the calendar day of the tap. */
function arrivalOf(body: PunchBodyDto, { person, rules, dateOfBirth, shops }: PersonFacts, day: Date, newPhone: boolean): Arrival {
  const rule = checkInRuleOn(rules, dateOfBirth, day);
  const homeId = shopOn(person, day);
  const allowed = allowedShopIds(homeId, rule);
  return {
    tap: body, location: body.location, newPhone, way: rule.way, mayBeOutside: rule.outside,
    shops: shops.filter(({ id }) => allowed.includes(id)),
    home: shops.find(({ id }) => id === homeId) ?? null,
  };
}

/**
 * Compares only what is fixed at the tap. A map point that is not kept, or no longer, cannot be compared; whether there was
 * one still can.
 */
function isSameTap({ kind, phoneTime, noLocation, photo, point }: Stored, body: PunchBodyDto): boolean {
  return kind === body.kind
    && readPhoneTime(phoneTime)!.getTime() === readPhoneTime(body.phoneTime)!.getTime()
    && noLocation === body.noLocation
    && (photo !== 'NONE') === body.photo
    && (!point || (['latitude', 'longitude', 'accuracy', 'ageSeconds', 'mock'] as const).every((field) => point[field] === body.location?.[field]));
}
