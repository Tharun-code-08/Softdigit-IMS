import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { loadWay } from '../attendance/attendance.loader';
import { checkInRuleOn, isUnder18 } from '../attendance/check-in-rule';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { formatDay } from '../payroll/pay-lines';
import { FacePictures, stepsOf } from './face-pictures.service';
import { faceCheckFrom, faceState, hadPictureAtTap, lastAnswer, refusalStands, type FaceState } from './face-rules';

type Who = { companyId: string; employeeId: string; timeZone: string };
/** `holds`: a check-in with another face, or without a registered one, does not count until HR accepts it. Otherwise it only gets a mark. */
export type MyFace = { state: FaceState; from: string; holds: boolean };

/** How somebody stands with the face check. */
@Injectable()
export class FaceStates {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly pictures: FacePictures,
  ) {}

  isOn(companyId: string): Promise<boolean> {
    return this.flags.isEnabled(companyId, 'hr-face');
  }

  /** From which day the company compares, and whether it holds back today, or on that day when it is still to come. Null while it does not compare, and no later day is set. */
  async check({ companyId, timeZone }: Pick<Who, 'companyId' | 'timeZone'>): Promise<{ from: Date; holds: boolean } | null> {
    if (!(await this.isOn(companyId))) return null;
    const [rules, today] = [await loadCompanyRules(this.prisma, companyId), businessDate(new Date(), timeZone)];
    const from = faceCheckFrom(rules, today);
    return from && { from, holds: ruleOn(rules, 'FACE_CHECK', from > today ? from : today) === 'HOLD' };
  }

  /**
   * Whether somebody who checks in by phone has no picture when they should. Not after a no that stands, and not on a day on which
   * we could not serve them. Under the lock on the employee, so no registration comes between.
   * `tap`: when it was, null when the phone is not sure. One from before HR asked for a new picture is not missing it.
   */
  async isMissing(tx: Prisma.TransactionClient, { companyId, employeeId }: Pick<Who, 'companyId' | 'employeeId'>, { tap, tapped, today }: { tap: Date | null; tapped: Date; today: Date }): Promise<boolean> {
    const who = { companyId, employeeId };
    if (await this.pictures.of(who, tx)) return false;
    if (await tx.hrFaceMiss.findFirst({ where: { ...who, day: tapped } })) return false;
    const steps = await stepsOf(tx, who);
    if (tap) {
      // The pictures themselves are gone, so the history says when each was registered.
      const registered = await tx.hrHistory.findMany({ where: { ...who, action: 'FACE_REGISTERED' }, select: { createdAt: true } });
      if (hadPictureAtTap(steps, registered.map(({ createdAt }) => createdAt), tap)) return false;
    }
    const answer = lastAnswer(steps);
    if (answer?.kind !== 'REFUSED') return true;
    return !refusalStands(await tx.hrPersonCheckInRule.findMany({ where: who, select: { id: true, validFrom: true } }), answer, today);
  }

  /** Null for whoever is not asked: the company does not compare, HR marks the days, no check-in is needed, or they are under 18. */
  async of(who: Who): Promise<MyFace | null> {
    const check = await this.check(who);
    if (!check) return null;
    const asked = { from: formatDay(check.from), holds: check.holds };
    const today = businessDate(new Date(), who.timeZone);
    const [{ rules, dateOfBirth }, steps, face] = await Promise.all([loadWay(this.prisma, who), stepsOf(this.prisma, who), this.pictures.of(who)]);
    if (isUnder18(dateOfBirth, today)) return null;
    const answer = lastAnswer(steps);
    if (answer?.kind === 'REFUSED') {
      const lines = await this.prisma.hrPersonCheckInRule.findMany({ where: { companyId: who.companyId, employeeId: who.employeeId }, select: { id: true, validFrom: true } });
      // HR marks their days because they refused, and they may still change their mind.
      if (refusalStands(lines, answer, today)) return { state: 'REFUSED', ...asked };
    }
    if (checkInRuleOn(rules, dateOfBirth, today).way !== 'PHONE') return null;
    return { state: answer?.kind === 'REFUSED' ? 'ASK' : faceState(steps, face), ...asked };
  }
}
