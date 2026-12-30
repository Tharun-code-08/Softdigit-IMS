import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { HrFace, Prisma } from '@prisma/client';
import { createHash, randomUUID } from 'node:crypto';
import { lockEmployee } from '../../common/auth/staff-phones';
import { onStoreOf, readStored, removeFile } from '../../common/private-files/file-turns';
import { openFile, sealFile } from '../../common/private-files/private-file';
import { StorageService } from '../../common/storage/storage.service';
import { PrismaService } from '../../prisma/prisma.service';
import type { RequestUser } from '../../common/types/request-user';
import type { Me } from '../attendance/me.service';
import { notAnEmployee } from '../attendance/punch-refusals';
import { recordHrChange } from '../employees/hr-history';
import { FaceGateway } from './face-gateway';
import { faceKeyName } from './face-key';
import { FaceMemory } from './face-memory.service';
import { alreadyRegistered, consentNeeded, sessionNotFound } from './face-refusals';
import { lastAnswer, voidedBy, type Compared } from './face-rules';

type Who = { companyId: string; employeeId: string };
type Tx = Prisma.TransactionClient;

/** Of a photo as the phone sent it. */
export const photoHash = (photo: Buffer): string => createHash('sha256').update(photo).digest('hex');

export const stepsOf = (db: Pick<Tx, 'hrFaceStep'>, { companyId, employeeId }: Who) =>
  db.hrFaceStep.findMany({ where: { companyId, employeeId }, orderBy: [{ at: 'desc' }, { id: 'desc' }] });

/** The registered picture of each person: one at most. It lies encrypted in the store of the server and is opened only in memory. */
@Injectable()
export class FacePictures {
  private readonly logger = new Logger(FacePictures.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly gateway: FaceGateway,
    private readonly memory: FaceMemory,
  ) {}

  of({ companyId, employeeId }: Who, db: Pick<Tx, 'hrFace'> = this.prisma): Promise<HrFace | null> {
    return db.hrFace.findFirst({ where: { companyId, employeeId, kept: true } });
  }

  async read({ id, companyId, storageKey, kekId, wrappedKey, ciphertext }: HrFace): Promise<Buffer> {
    return openFile({ companyId, name: faceKeyName(id) }, await readStored(this.storage, storageKey), { kekId, wrappedKey, ciphertext });
  }

  /** `hash`: of the photo as it was sent. The same one a moment later is not compared again. Throws when nobody can say now. */
  async compare(face: HrFace, photo: Buffer, hash?: string): Promise<Compared> {
    const known = hash ? await this.memory.resultOf(face.id, hash).catch(() => null) : null;
    if (known) return known;
    const result = await this.gateway.compare(await this.read(face), photo);
    if (hash) await this.memory.keepResult(face.id, hash, result).catch(() => undefined);
    return result;
  }

  /**
   * Only while there is none. The row before the file, and marked as kept after it: what breaks off is left to the daily job.
   * `session`: the steps at its start, because a no or a word of HR since then ends it.
   */
  async register(user: RequestUser, { companyId, employeeId, userId }: Me, picture: Buffer, session: { voidedBy: string | null }): Promise<void> {
    const id = randomUUID();
    const { file, key } = sealFile({ companyId, name: faceKeyName(id) }, picture);
    const face = await this.prisma.hrFace.create({
      data: { id, companyId, employeeId, registeredAt: new Date(), storageKey: `tenant-${companyId}/hr-faces/${id}`, sizeBytes: picture.length, ...key },
    });
    try {
      await onStoreOf(companyId, () => this.storage.writeBuffer(face.storageKey, file, { companyId, contentType: 'application/octet-stream' })).catch((error: unknown) => { throw new Error(`Not stored: ${error instanceof Error ? error.name : 'unknown'}`); });
      await this.prisma.$transaction(async (tx) => {
        if ((await lockEmployee(tx, companyId, employeeId))?.userId !== userId) throw notAnEmployee();
        // All of it can have changed while Amazon looked.
        const steps = await stepsOf(tx, { companyId, employeeId });
        if (lastAnswer(steps)?.kind !== 'AGREED') throw consentNeeded();
        if (voidedBy(steps) !== session.voidedBy) throw sessionNotFound();
        if (await this.of({ companyId, employeeId }, tx)) throw alreadyRegistered();
        await tx.hrFace.update({ where: { id }, data: { kept: true } });
        await recordHrChange(tx, user, { action: 'FACE_REGISTERED', employeeId, changes: [] });
      });
    } catch (error) {
      // After any other error nobody can tell whether the last step was done, so the daily job looks at it.
      if (error instanceof HttpException) await this.removeAll([face]);
      throw error;
    }
  }

  /** From now on this is not the picture of the person any more. Its file goes with removeAll, once the transaction is through. */
  async drop(tx: Pick<Tx, 'hrFace'>, { companyId, employeeId }: Who): Promise<HrFace[]> {
    const faces = await tx.hrFace.findMany({ where: { companyId, employeeId, kept: true } });
    if (faces.length) await tx.hrFace.updateMany({ where: { id: { in: faces.map(({ id }) => id) } }, data: { kept: false } });
    return faces;
  }

  /** What cannot be deleted now is deleted by the daily job. */
  async removeAll(faces: HrFace[]): Promise<number> {
    let removed = 0;
    for (const { id, companyId, storageKey } of faces) {
      try {
        await removeFile(this.storage, companyId, storageKey);
        await this.prisma.hrFace.deleteMany({ where: { id, kept: false } });
        removed += 1;
      } catch (error) {
        this.logger.warn(`A picture is left to the daily job: ${error instanceof Error ? error.name : 'unknown'}`);
      }
    }
    return removed;
  }
}
