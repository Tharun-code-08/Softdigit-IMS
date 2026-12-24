import { ConflictException, HttpException, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import type { HrPunch, HrPunchPhoto } from '@prisma/client';
import { isUUID } from 'class-validator';
import { randomUUID } from 'node:crypto';
import { StorageService } from '../../common/storage/storage.service';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { PrismaService } from '../../prisma/prisma.service';
import { loadWay } from './attendance.loader';
import { checkInRuleOn } from './check-in-rule';
import { MeService, type Headers, type Me } from './me.service';
import { drawAgain, keptSince, sealPhoto } from './punch-photo';
import { badPhoto, punchNotFound } from './punch-refusals';
import type { PhotoSentDto } from './punches.dto';
import { Turns, within } from './turns';

const HERE: PhotoSentDto = { photo: 'HERE' };
/** The server does not keep it. */
const NONE: PhotoSentDto = { photo: 'NONE' };
/** One picture can need most of the memory of the server, so all companies draw one after the other. */
const DRAWING = 'drawing';
/** For one file. The phone gives up after a minute, and the photos of the whole company wait. */
const STORE_ANSWERS_WITHIN = 30_000;

/** Takes and deletes the photos of check-ins. They lie encrypted in the store of the server. OpenPunchService shows them. */
@Injectable()
export class PunchPhotosService {
  private readonly logger = new Logger(PunchPhotosService.name);
  /** By the check-in, DRAWING, and the company for work on its files. */
  private readonly turns = new Turns();

  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
    private readonly storage: StorageService,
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
    if (await this.isMarkedByHr(me, punch)) {
      await this.prisma.hrPunch.updateMany({ where: { id: punchId, photo: 'WAITING' }, data: { photo: 'NOT_KEPT' } });
      return NONE;
    }
    const drawn = await this.turns.take(DRAWING, () => drawAgain(photo));
    // Whatever the store says, also about the space of the company: the phone keeps the photo and tries again.
    await this.keep(punch, drawn).catch((error: unknown) => { throw this.notStored(error); });
    return HERE;
  }

  /** By now: when the check-in arrived, the birth date can have been missing. */
  private async isMarkedByHr(me: Me, { time }: HrPunch): Promise<boolean> {
    const { rules, dateOfBirth } = await loadWay(this.prisma, me);
    return checkInRuleOn(rules, dateOfBirth, businessDate(time, me.timeZone)).way === 'HR_MARKS';
  }

  private notStored(error: unknown) {
    this.logger.error('A photo of a check-in was not stored', error instanceof Error ? error.stack : String(error));
    return new ServiceUnavailableException({ code: 'PHOTO_NOT_STORED', message: 'The photo could not be saved. It is sent again later.' });
  }

  /**
   * The row before the file, and marked as kept after it. When this breaks off, the row stays and the daily job deletes what
   * there is: nobody can tell here whether the last step was done.
   */
  private async keep({ id: punchId, companyId, receivedAt }: HrPunch, photo: Buffer): Promise<void> {
    const id = randomUUID();
    const { file, key } = sealPhoto(companyId, id, photo);
    const row = await this.prisma.hrPunchPhoto.create({
      data: { id, companyId, punchId, receivedAt, createdAt: new Date(), storageKey: `tenant-${companyId}/hr-punch-photos/${id}`, sizeBytes: photo.length, ...key },
    });
    await this.onStore(companyId, () => this.storage.writeBuffer(row.storageKey, file, { companyId, contentType: 'application/octet-stream' }));
    const isFirst = await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.hrPunch.updateMany({ where: { id: punchId, photo: 'WAITING' }, data: { photo: 'HERE' } });
      if (count) await tx.hrPunchPhoto.update({ where: { id }, data: { kept: true } });
      return count > 0;
    });
    // The same photo sent to two servers at once: the other one was faster.
    if (!isFirst) await this.remove(row).catch((error: unknown) => this.logger.warn(`A second photo is left to the daily job: ${String(error)}`));
  }

  /** The file first, so a photo only counts as gone when it is. Safe to do twice, also at the same moment. */
  async remove({ id, companyId, punchId, storageKey, kept }: Pick<HrPunchPhoto, 'id' | 'companyId' | 'punchId' | 'storageKey' | 'kept'>): Promise<void> {
    await this.onStore(companyId, () => this.removeFile(storageKey));
    await this.prisma.$transaction(async (tx) => {
      if (kept) await tx.hrPunch.updateMany({ where: { id: punchId, photo: 'HERE' }, data: { photo: 'NOT_KEPT' } });
      await tx.hrPunchPhoto.deleteMany({ where: { id } });
    });
  }

  /**
   * One file of a company after the other. The store books each one on the space of the company, and that gives up when many
   * come at the same moment, as when a shop opens. A file that comes too late has its row, so the daily job finds it.
   */
  private onStore<T>(companyId: string, work: () => Promise<T>): Promise<T> {
    return this.turns.take(companyId, () => within(STORE_ANSWERS_WITHIN, work()));
  }

  private async removeFile(storageKey: string): Promise<void> {
    try {
      await this.storage.deleteObject(storageKey);
    } catch (error) {
      // The accounting of the store refuses while it does not know how a write ended. Then there may be no file at all.
      if (!(error instanceof ConflictException) || (await this.storage.exists(storageKey))) throw error;
    }
  }
}
