import { ConflictException, Injectable, Logger, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { AuditAction, MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import { HrOffice, hrRefusal, type HrRules } from '../../common/auth/hr-office.service';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { AuditService } from '../audit/audit.service';
import { recordHrChange, type AttendanceAction } from '../employees/hr-history';
import { hasLeft } from '../employees/leaving';
import { notSwitchedOn } from '../hr-setup/hr-attendance.guard';
import type { FacePersonDto, FaceToConfirmDto, OpenedFaceDto } from './hr-faces.dto';
import { FacePictures, stepsOf } from './face-pictures.service';
import { lastAnswer } from './face-rules';
import { FaceStates } from './face-state.service';

type Employee = { id: string; userId: string | null };
type Owners = Pick<RequestUser, 'id' | 'ownEmployeeId'>[];
type Tx = Prisma.TransactionClient;

/** What HR and the Owner see and decide about the registered pictures. Each picture that is opened is written to the audit log. */
@Injectable()
export class HrFacesService {
  private readonly logger = new Logger(HrFacesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly states: FaceStates,
    private readonly pictures: FacePictures,
  ) {}

  /** The registrations that this person can confirm, the oldest first. */
  async toConfirm(user: RequestUser): Promise<FaceToConfirmDto[]> {
    const { companyId, office } = await this.open(user);
    const [faces, owners] = await Promise.all([
      this.prisma.hrFace.findMany({
        where: { companyId, kept: true, confirmedAt: null }, orderBy: [{ registeredAt: 'asc' }, { id: 'asc' }],
        select: { registeredAt: true, employee: { select: { id: true, userId: true, name: true, employeeCode: true, status: true, isActive: true } } },
      }),
      this.owners(companyId),
    ]);
    return faces
      .filter(({ employee }) => !hasLeft(employee) && !whyNot(office, owners, employee))
      .map(({ registeredAt, employee: { id, name, employeeCode } }) => ({ employeeId: id, name, employeeCode, registeredAt: registeredAt.toISOString() }));
  }

  async of(user: RequestUser, employeeId: string): Promise<FacePersonDto> {
    const { companyId, office } = await this.open(user);
    const who = { companyId, employeeId };
    const employee = await this.employee(companyId, employeeId);
    const timeZone = await companyTimeZone(this.prisma, companyId);
    const [face, mine, steps, owners] = await Promise.all([
      this.prisma.hrFace.findFirst({ where: { ...who, kept: true }, select: { id: true, registeredAt: true, confirmedAt: true, confirmedBy: { select: { name: true } } } }),
      this.states.of({ ...who, timeZone }), stepsOf(this.prisma, who), this.owners(companyId),
    ]);
    const answer = lastAnswer(steps);
    // The picture itself is gone, so the history says it.
    const before = await this.prisma.hrHistory.findFirst({ where: { ...who, action: 'FACE_CONFIRMED', ...(face && { createdAt: { lt: face.registeredAt } }) }, orderBy: { createdAt: 'desc' }, select: { createdAt: true } });
    return {
      state: mine?.state ?? null, from: mine?.from ?? null,
      answeredAt: answer?.at.toISOString() ?? null,
      picture: face && { id: face.id, registeredAt: face.registeredAt.toISOString(), confirmedAt: face.confirmedAt?.toISOString() ?? null, confirmedBy: face.confirmedBy?.name ?? null },
      confirmedBefore: before?.createdAt.toISOString() ?? null,
      mayDecide: whyNot(office, owners, employee) === null,
    };
  }

  /** Decrypted only in memory. */
  async openPicture(user: RequestUser, employeeId: string): Promise<OpenedFaceDto> {
    const { companyId, office } = await this.open(user);
    await this.assertMay(office, await this.employee(companyId, employeeId), companyId);
    const face = await this.pictures.of({ companyId, employeeId });
    if (!face) throw noPicture();
    const picture = await this.pictures.read(face).catch((error: unknown) => {
      this.logger.error(`A registered picture could not be opened: ${error instanceof Error ? error.name : 'unknown'}`);
      throw new ServiceUnavailableException({ code: 'PHOTO_NOT_OPENED', message: 'The picture could not be opened. Try it again later. If it stays like this, ask support.' });
    });
    // Before the answer: nobody sees it without a line.
    await this.audit.logRequired({ companyId, userId: user.id, action: AuditAction.SECRET_ACCESSED, entityType: 'HR_FACE', entityId: face.id, newValues: { employeeId } });
    return { id: face.id, photo: picture.toString('base64') };
  }

  /** To look at beside the photo of a check-in; whoever asks writes it to the audit log. Null when there is none, or not for this person. */
  async besideCheckIn(user: RequestUser, employeeId: string): Promise<Buffer | null> {
    const companyId = requireCompanyId(user);
    if (!(await this.states.isOn(companyId))) return null;
    const [office, owners, employee, face] = await Promise.all([this.hrOffice.rulesFor(user), this.owners(companyId), this.employee(companyId, employeeId), this.pictures.of({ companyId, employeeId })]);
    if (!face || whyNot(office, owners, employee)) return null;
    return this.pictures.read(face).catch((error: unknown) => {
      this.logger.error(`A registered picture could not be opened: ${error instanceof Error ? error.name : 'unknown'}`);
      return null;
    });
  }

  /** It is this person. `id`: of the picture that was looked at. */
  confirm(user: RequestUser, employeeId: string, id: string): Promise<{ ok: true }> {
    return this.decide(user, employeeId, id, { action: 'FACE_CONFIRMED' }, async (tx) => {
      const { count } = await tx.hrFace.updateMany({ where: { id, confirmedAt: null }, data: { confirmedAt: new Date(), confirmedById: user.id } });
      if (!count) throw changedMeanwhile();
    });
  }

  /** The picture is deleted, and the app asks the person for a new one. */
  async askAgain(user: RequestUser, employeeId: string, id: string, reason: string): Promise<{ ok: true }> {
    const { companyId } = await this.open(user);
    const face = await this.pictures.of({ companyId, employeeId });
    const done = await this.decide(user, employeeId, id, { action: 'FACE_ASKED_AGAIN', reason }, async (tx) => {
      await this.pictures.drop(tx, { companyId, employeeId });
      await tx.hrFaceStep.create({ data: { companyId, employeeId, kind: 'AGAIN', at: new Date(), byId: user.id } });
    });
    if (face?.id === id) await this.pictures.removeAll([face]);
    return done;
  }

  private async decide(user: RequestUser, employeeId: string, id: string, entry: { action: AttendanceAction; reason?: string }, work: (tx: Tx) => Promise<void>): Promise<{ ok: true }> {
    const { companyId, office } = await this.open(user);
    const owners = await this.owners(companyId);
    await this.prisma.$transaction(async (tx) => {
      const employee = await lockEmployee(tx, companyId, employeeId);
      if (!employee) throw noEmployee();
      refuseUnlessTheirs(office, owners, employee);
      if ((await this.pictures.of({ companyId, employeeId }, tx))?.id !== id) throw changedMeanwhile();
      await work(tx);
      await recordHrChange(tx, user, { ...entry, employeeId, changes: [] });
    });
    return { ok: true };
  }

  private async open(user: RequestUser): Promise<{ companyId: string; office: HrRules }> {
    const companyId = requireCompanyId(user);
    if (!(await this.states.isOn(companyId))) throw notSwitchedOn();
    const office = await this.hrOffice.rulesFor(user);
    office.assertMayChangePeople('Only the Owner and HR can see this.');
    return { companyId, office };
  }

  private async assertMay(office: HrRules, employee: Employee, companyId: string): Promise<void> {
    refuseUnlessTheirs(office, await this.owners(companyId), employee);
  }

  private async employee(companyId: string, id: string): Promise<Employee> {
    const employee = await this.prisma.employee.findFirst({ where: { id, companyId }, select: { id: true, userId: true } });
    if (!employee) throw noEmployee();
    return employee;
  }

  private async owners(companyId: string): Promise<Owners> {
    const members = await this.prisma.companyMembership.findMany({ where: { companyId, status: MembershipStatus.ACTIVE, role: { name: RoleName.OWNER } }, select: { userId: true, ownEmployeeId: true } });
    return members.map(({ userId, ownEmployeeId }) => ({ id: userId, ownEmployeeId: ownEmployeeId ?? undefined }));
  }
}

/** Nobody decides about their own picture but the Owner, and only the Owner about that of an Owner. */
function whyNot(office: HrRules, owners: Owners, employee: Employee): 'OWN_RECORD' | 'OWNER_ONLY' | null {
  if (office.isOwner) return null;
  if (office.isTheirs(employee)) return 'OWN_RECORD';
  return owners.some(({ id, ownEmployeeId }) => id === employee.userId || ownEmployeeId === employee.id) ? 'OWNER_ONLY' : null;
}

function refuseUnlessTheirs(office: HrRules, owners: Owners, employee: Employee): void {
  const refusal = whyNot(office, owners, employee);
  if (refusal) throw hrRefusal(refusal, refusal === 'OWN_RECORD' ? 'This is your own picture. Only the Owner or somebody else in HR can look at it.' : 'This is the picture of the Owner. Only the Owner can look at it.');
}

const noEmployee = () => new NotFoundException('Employee not found.');
const noPicture = () => new NotFoundException('No picture is registered for this person. Load the page again.');
const changedMeanwhile = () => new ConflictException({ code: 'CHANGED_MEANWHILE', message: 'The picture is another one now, or somebody has confirmed it already. Load the page again.' });
