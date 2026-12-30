import { Injectable } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { loadWay } from '../attendance/attendance.loader';
import { checkInRuleOn, isUnder18 } from '../attendance/check-in-rule';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { formatDay } from '../payroll/pay-lines';
import { FacePictures, stepsOf } from './face-pictures.service';
import { faceCheckFrom, faceState, lastAnswer, refusalStands, type FaceState } from './face-rules';

type Who = { companyId: string; employeeId: string; timeZone: string };
export type MyFace = { state: FaceState; from: string };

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

  /** From which day the company compares. Null while it does not, and no later day is set. */
  async from({ companyId, timeZone }: Pick<Who, 'companyId' | 'timeZone'>): Promise<Date | null> {
    return (await this.isOn(companyId)) ? faceCheckFrom(await loadCompanyRules(this.prisma, companyId), businessDate(new Date(), timeZone)) : null;
  }

  /**
   * Whether somebody who checks in by phone has no picture when they should. Not after a no that stands, and not on a day on which
   * we could not serve them. Under the lock on the employee, so no registration comes between.
   */
  async isMissing(tx: Prisma.TransactionClient, { companyId, employeeId }: Pick<Who, 'companyId' | 'employeeId'>, { tapped, today }: { tapped: Date; today: Date }): Promise<boolean> {
    const who = { companyId, employeeId };
    if (await this.pictures.of(who, tx)) return false;
    if (await tx.hrFaceMiss.findFirst({ where: { ...who, day: tapped } })) return false;
    const answer = lastAnswer(await stepsOf(tx, who));
    if (answer?.kind !== 'REFUSED') return true;
    return !refusalStands(await tx.hrPersonCheckInRule.findMany({ where: who, select: { id: true, validFrom: true } }), answer, today);
  }

  /** Null for whoever is not asked: the company does not compare, HR marks the days, no check-in is needed, or they are under 18. */
  async of(who: Who): Promise<MyFace | null> {
    const from = await this.from(who);
    if (!from) return null;
    const today = businessDate(new Date(), who.timeZone);
    const [{ rules, dateOfBirth }, steps, face] = await Promise.all([loadWay(this.prisma, who), stepsOf(this.prisma, who), this.pictures.of(who)]);
    if (isUnder18(dateOfBirth, today)) return null;
    const answer = lastAnswer(steps);
    if (answer?.kind === 'REFUSED') {
      const lines = await this.prisma.hrPersonCheckInRule.findMany({ where: { companyId: who.companyId, employeeId: who.employeeId }, select: { id: true, validFrom: true } });
      // HR marks their days because they refused, and they may still change their mind.
      if (refusalStands(lines, answer, today)) return { state: 'REFUSED', from: formatDay(from) };
    }
    if (checkInRuleOn(rules, dateOfBirth, today).way !== 'PHONE') return null;
    return { state: answer?.kind === 'REFUSED' ? 'ASK' : faceState(steps, face), from: formatDay(from) };
  }
}
