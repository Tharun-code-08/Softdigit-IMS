import { Injectable, Logger } from '@nestjs/common';
import type { HrPunch, Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import { businessDate } from '../../common/utils/business-date';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { readStored } from '../../common/private-files/file-turns';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import { momentAfter } from '../attendance/day-changes';
import { addDays, loadDays } from '../attendance/person-days';
import { openPhoto } from '../attendance/punch-photo';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { closedDays, shareMonths } from '../hr-setup/month-lock';
import { FaceServiceAway, PictureNotReadable } from './face-gateway';
import { FacePictures, photoHash } from './face-pictures.service';
import { judgeFace, type CheckResult } from './face-rules';
import { FaceStates } from './face-state.service';

type PunchOf = Pick<HrPunch, 'id' | 'companyId' | 'employeeId'>;
/** AWAY: the service does not answer. BROKEN: something is wrong with this one. */
export type StoredTry = 'DONE' | 'AWAY' | 'BROKEN';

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

  /** By the day of the tap. Asked before the photo is stored; `wait` then notes it. One that came without a registered picture is for HR to decide about. */
  async isAsked({ companyId, time, marks }: Pick<HrPunch, 'companyId' | 'time' | 'marks'>, timeZone: string): Promise<boolean> {
    if (marks.includes('FACE_NOT_REGISTERED')) return false;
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

  /** Later, with the photo from the store. */
  async compareStored(punch: PunchOf): Promise<StoredTry> {
    try {
      const photo = await this.prisma.hrPunchPhoto.findFirst({ where: { punchId: punch.id, kept: true } });
      const read = async () => openPhoto(await readStored(this.storage, photo!.storageKey), photo!);
      await this.settle(punch, photo ? await this.compare(punch, read) : 'NOT_CHECKED');
      return 'DONE';
    } catch (error) {
      this.note(error);
      return error instanceof FaceServiceAway ? 'AWAY' : 'BROKEN';
    }
  }

  private async compare(punch: PunchOf, photo: () => Promise<Buffer>, hash?: string): Promise<CheckResult> {
    const face = await this.pictures.of(punch);
    if (!face) return 'NOT_CHECKED';
    try {
      return await this.pictures.compare(face, await photo(), hash);
    } catch (error) {
      if (error instanceof PictureNotReadable) return 'NOT_CHECKED';
      throw error;
    }
  }

  /** Writes the result, once. With another face HR looks again at what it accepted before. A check-in of a closed month is not changed. */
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
      const theirs = people.get(employeeId);
      const day = theirs?.days.find(({ punches }) => punches.some((punch) => punch.id === id));
      if (!theirs || !day || (await closedDays(tx, companyId, employeeId, [day.date])).size) return;
      const judged = judgeFace(result, ruleOn(await loadCompanyRules(tx, companyId), 'FACE_CHECK', tapped));
      if (!judged) return;
      const faceAt = judged.mark === 'FACE_DIFFERENT' ? momentAfter(theirs.facts, new Date()) : undefined;
      await tx.hrPunch.update({ where: { id }, data: { marks: { push: judged.mark }, faceAt, ...(judged.refused && { refused: true }) } });
    }, { maxWait: 20_000, timeout: 20_000 });
  }

  private note(error: unknown): void {
    if (!(error instanceof FaceServiceAway)) this.logger.warn(`The photo of a check-in was not compared: ${error instanceof Error ? error.name : 'unknown'}`);
  }
}
