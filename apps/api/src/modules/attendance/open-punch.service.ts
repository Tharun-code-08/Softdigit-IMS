import { Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuditAction, type HrPunchPhoto } from '@prisma/client';
import { HrOffice } from '../../common/auth/hr-office.service';
import { StorageService } from '../../common/storage/storage.service';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { HrFacesService } from '../hr-face/hr-faces.service';
import type { OpenedPunchDto } from './attendance.dto';
import { keptSince, openPhoto } from './punch-photo';
import { within } from '../../common/private-files/turns';

const STORE_ANSWERS_WITHIN = 30_000;

/** Shows the photo and the map point of a check-in, and beside a mark about the face the registered picture. Both are decrypted only in memory. */
@Injectable()
export class OpenPunchService {
  private readonly logger = new Logger(OpenPunchService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly storage: StorageService,
    private readonly faces: HrFacesService,
  ) {}

  async open(user: RequestUser, id: string): Promise<OpenedPunchDto> {
    const companyId = requireCompanyId(user);
    (await this.hrOffice.rulesFor(user)).assertMayChangePeople();
    const punch = await this.prisma.hrPunch.findFirst({
      where: { id, companyId },
      select: { employeeId: true, receivedAt: true, marks: true, point: { select: { latitude: true, longitude: true, accuracy: true } }, photos: { where: { kept: true }, take: 1 } },
    });
    if (!punch) throw new NotFoundException('This check-in was not found. Load the page again.');
    // The daily job may not have been here yet.
    const isOver = punch.receivedAt < keptSince(new Date());
    const point = isOver ? null : punch.point;
    const photo = isOver || !punch.photos.length ? null : await this.read(punch.photos[0]);
    const isAboutFace = punch.marks.some((mark) => mark === 'FACE_DIFFERENT' || mark === 'FACE_NOT_CHECKED' || mark === 'FACE_NOT_REGISTERED');
    const face = photo && isAboutFace ? await this.faces.besideCheckIn(user, punch.employeeId) : null;
    // Before the answer: nobody sees it without a line.
    await this.audit.logRequired({
      companyId, userId: user.id, action: AuditAction.SECRET_ACCESSED, entityType: 'HR_PUNCH', entityId: id,
      newValues: { employeeId: punch.employeeId, photo: photo !== null, point: point !== null, ...(face && { face: true }) },
    });
    return { photo: photo && photo.toString('base64'), point, face: face && face.toString('base64') };
  }

  private async read(row: HrPunchPhoto): Promise<Buffer> {
    try {
      return openPhoto(await within(STORE_ANSWERS_WITHIN, this.storage.readBuffer(row.storageKey)), row);
    } catch (error) {
      this.logger.error(`The photo ${row.id} of a check-in could not be opened`, error instanceof Error ? error.stack : String(error));
      throw new ServiceUnavailableException({ code: 'PHOTO_NOT_OPENED', message: 'The photo could not be opened. Try it again later. If it stays like this, ask support.' });
    }
  }
}
