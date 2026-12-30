import { HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { HrPunch, HrPunchPhoto } from '@prisma/client';
import { isUUID } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { inDrawingTurn, onStoreOf, removeFile } from '../../common/private-files/file-turns';
import { Turns } from '../../common/private-files/turns';
import { StorageService } from '../../common/storage/storage.service';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { PrismaService } from '../../prisma/prisma.service';
import { PunchFaces } from '../hr-face/punch-faces.service';
import { loadWay } from './attendance.loader';
import { checkInRuleOn, type CheckInWay } from './check-in-rule';
import { MeService, type Headers, type Me } from './me.service';
import { drawAgain, keptSince, sealPhoto } from './punch-photo';
import { badPhoto, punchNotFound } from './punch-refusals';
import type { PhotoSentDto } from './punches.dto';

const HERE: PhotoSentDto = { photo: 'HERE' };
/** The server does not keep it. */
const NONE: PhotoSentDto = { photo: 'NONE' };

/** Takes and deletes the photos of check-ins. They lie encrypted in the store of the server. OpenPunchService shows them. */
@Injectable()
export class PunchPhotosService {
  private readonly logger = new Logger(PunchPhotosService.name);
  /** By the check-in. */
  private readonly turns = new Turns();

  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
    private readonly storage: StorageService,
    private readonly faces: PunchFaces,
  ) {}

  /** After an answer, BAD_PHOTO and PUNCH_NOT_FOUND the phone deletes the photo, so a fault of the server never looks like one of them. */
  async receive(user: RequestUser, headers: Headers, punchId: string, photo: Buffer | undefined): Promise<PhotoSentDto> {
    try {
      const me = await this.me.get(user, headers);
      const id = (await this.punchOf(me, punchId)).id;
      if (!photo) throw badPhoto();
      return await this.turns.take(id, () => this.take(me, id, photo));
    } catch (error) {
      throw error instanceof HttpException ? error : this.notStored(error);
    }
  }

  private async punchOf({ companyId, employeeId }: Me, id: string): Promise<HrPunch> {
    const punch = isUUID(id) ? await this.prisma.hrPunch.findFirst({ where: { id, companyId, employeeId } }) : null;
    if (!punch) throw punchNotFound();
    return punch;
  }

  /** In the turn of the check-in, so the photo of one that has it already is not drawn. */
  private async take(me: Me, punchId: string, photo: Buffer): Promise<PhotoSentDto> {
    const punch = await this.punchOf(me, punchId);
    if (punch.receivedAt < keptSince(new Date())) return NONE;
    if (punch.photo !== 'WAITING') return punch.photo === 'HERE' ? HERE : NONE;
    const way = await this.wayOf(me, punch);
    if (way === 'HR_MARKS') {
      await this.prisma.hrPunch.updateMany({ where: { id: punchId, photo: 'WAITING' }, data: { photo: 'NOT_KEPT' } });
      return NONE;
    }
    const drawn = await inDrawingTurn(() => drawAgain(photo));
    // Whatever the store says, also about the space of the company: the phone keeps the photo and tries again.
    const isCompared = await this.keep(punch, drawn, way === 'PHONE' && (await this.faces.isAsked(punch, me.timeZone))).catch((error: unknown) => { throw this.notStored(error); });
    if (isCompared) await this.faces.compareNow(punch, photo, drawn);
    return HERE;
  }

  /** By now: when the check-in arrived, the birth date can have been missing. */
  private async wayOf(me: Me, { time }: HrPunch): Promise<CheckInWay> {
    const { rules, dateOfBirth } = await loadWay(this.prisma, me);
    return checkInRuleOn(rules, dateOfBirth, businessDate(time, me.timeZone)).way;
  }

  private notStored(error: unknown) {
    this.logger.error('A photo of a check-in was not stored', error instanceof Error ? error.stack : String(error));
    return new ServiceUnavailableException({ code: 'PHOTO_NOT_STORED', message: 'The photo could not be saved. It is sent again later.' });
  }

  /**
   * Also for a while after the plan has ended: SubscriptionWriteGuard says until when.
   * The row before the file, and marked as kept after it. When this breaks off, the row stays and the daily job deletes what
   * there is: nobody can tell here whether the last step was done. Answers whether its face now waits to be compared.
   */
  private async keep(punch: HrPunch, photo: Buffer, isAsked: boolean): Promise<boolean> {
    const { id: punchId, companyId, receivedAt } = punch;
    const id = randomUUID();
    const { file, key } = sealPhoto(companyId, id, photo);
    const row = await this.prisma.hrPunchPhoto.create({
      data: { id, companyId, punchId, receivedAt, createdAt: new Date(), storageKey: `tenant-${companyId}/hr-punch-photos/${id}`, sizeBytes: photo.length, ...key },
    });
    await onStoreOf(companyId, () => this.storage.writeBuffer(row.storageKey, file, { companyId, contentType: 'application/octet-stream', afterPlanEnded: true }));
    const isFirst = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.hrPunch.updateMany({ where: { id: punchId, photo: 'WAITING' }, data: { photo: 'HERE' } });
      if (count) await tx.hrPunchPhoto.update({ where: { id }, data: { kept: true } });
      if (count && isAsked) await this.faces.wait(tx, punch);
      return count > 0;
    });
    // The same photo sent to two servers at once: the other one was faster.
    if (!isFirst) await this.remove(row).catch((error: unknown) => this.logger.warn(`A second photo is left to the daily job: ${String(error)}`));
    return isFirst && isAsked;
  }

  /** The file first, so a photo only counts as gone when it is. Safe to do twice, also at the same moment. */
  async remove({ id, companyId, punchId, storageKey, kept }: Pick<HrPunchPhoto, 'id' | 'companyId' | 'punchId' | 'storageKey' | 'kept'>): Promise<void> {
    await removeFile(this.storage, companyId, storageKey);
    await this.prisma.$transaction(async (tx) => {
      if (kept) await tx.hrPunch.updateMany({ where: { id: punchId, photo: 'HERE' }, data: { photo: 'NOT_KEPT' } });
      await tx.hrPunchPhoto.deleteMany({ where: { id } });
    });
  }
}
