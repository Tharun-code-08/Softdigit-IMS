import { Injectable, Logger } from '@nestjs/common';
import type { HrPunch, Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import { businessDate } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { readStored } from '../../common/private-files/file-turns';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, loadDays } from '../attendance/person-days';
import { openPhoto } from '../attendance/punch-photo';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { closedDays, shareMonths } from '../hr-setup/month-lock';
import { FaceServiceAway } from './face-gateway';
import { FacePictures, photoHash } from './face-pictures.service';
import { judgeFace, type CheckResult } from './face-rules';
import { FaceStates } from './face-state.service';

type PunchOf = Pick<HrPunch, 'id' | 'companyId' | 'employeeId'>;

/** Compares the photo of a check-in with the registered picture of the person, and marks the check-in by the result. */
@Injectable()
export class PunchFaces {
  private readonly logger = new Logger(PunchFaces.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly states: FaceStates,
    private readonly pictures: FacePictures,
  ) {}

  /** By the day of the tap. Asked before the photo is stored; `wait` then notes it. */
  async isAsked({ companyId, time }: Pick<HrPunch, 'companyId' | 'time'>, timeZone: string): Promise<boolean> {
    return (await this.states.isOn(companyId)) && ruleOn(await loadCompanyRules(this.prisma, companyId), 'FACE_CHECK', businessDate(time, timeZone)) !== 'OFF';
  }

  /** In the transaction that keeps the photo, so that none is forgotten. */
  async wait(tx: Pick<Prisma.TransactionClient, 'hrFaceCheck'>, { id: punchId, companyId }: PunchOf): Promise<void> {
    await tx.hrFaceCheck.create({ data: { punchId, companyId, since: new Date() } });
  }

  /** At once, with the photo in hand. Never throws: what does not work now is tried again by the job. */
  async compareNow(punch: PunchOf, sent: Buffer, drawn: Buffer): Promise<void> {
    try {
      await this.settle(punch, await this.compare(punch, async () => drawn, photoHash(sent)));
    } catch (error) {
      this.note(error);
    }
  }

  /** Later, with the photo from the store. False when it did not work this time either. */
  async compareStored(punch: PunchOf): Promise<boolean> {
    try {
      const photo = await this.prisma.hrPunchPhoto.findFirst({ where: { punchId: punch.id, kept: true } });
      const read = async () => openPhoto(await readStored(this.storage, photo!.storageKey), photo!);
      await this.settle(punch, photo ? await this.compare(punch, read) : 'NOT_CHECKED');
      return true;
    } catch (error) {
      this.note(error);
      return false;
    }
  }

  private async compare(punch: PunchOf, photo: () => Promise<Buffer>, hash?: string): Promise<CheckResult> {
    const face = await this.pictures.of(punch);
    return face ? this.pictures.compare(face, await photo(), hash) : 'NOT_CHECKED';
  }

  /** Writes the result, once. What HR decided about the check-in stays, and one of a closed month is not changed. */
  async settle({ id, companyId, employeeId }: PunchOf, result: CheckResult): Promise<void> {
    await this.prisma.$transaction(async (tx) => {
      await shareMonths(tx, companyId);
      if (!(await lockEmployee(tx, companyId, employeeId))) return;
      if (!(await tx.hrFaceCheck.deleteMany({ where: { punchId: id, companyId } })).count) return;
      if (result === 'SAME') return;
      const { time } = await tx.hrPunch.findUniqueOrThrow({ where: { id }, select: { time: true } });
      const timeZone = await companyTimeZone(tx, companyId);
      const tapped = businessDate(time, timeZone);
      // A check-in can belong to the day beside that of its tap.
      const people = await loadDays(tx, { companyId, employeeIds: [employeeId], from: addDays(tapped, -2), to: addDays(tapped, 2), now: new Date(), timeZone });
      const day = people.get(employeeId)?.days.find(({ punches }) => punches.some((punch) => punch.id === id));
      if (!day || (await closedDays(tx, companyId, employeeId, [day.date])).size) return;
      const judged = judgeFace(result, ruleOn(await loadCompanyRules(tx, companyId), 'FACE_CHECK', tapped));
      if (judged) await tx.hrPunch.update({ where: { id }, data: { marks: { push: judged.mark }, ...(judged.refused && { refused: true }) } });
    }, { maxWait: 20_000, timeout: 20_000 });
  }

  private note(error: unknown): void {
    if (!(error instanceof FaceServiceAway)) this.logger.warn(`The photo of a check-in was not compared: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}
