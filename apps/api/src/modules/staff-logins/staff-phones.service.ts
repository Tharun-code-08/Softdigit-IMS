import { ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuditAction, MembershipStatus, Prisma, RoleName, StaffPhoneState, type StaffPhone } from '@prisma/client';
import { HR_APP_CLIENT } from '../../common/auth/app-session';
import { endSessionsIn } from '../../common/auth/company-sessions';
import { signInEnded } from '../../common/auth/hr-app-refusals';
import { assertPayShown, isHiddenLogin } from '../../common/auth/hidden-pay';
import { HrRules } from '../../common/auth/hr-office.service';
import { assertMayTouchLogin, placeIn, seesPayIn } from '../../common/auth/pay-logins';
import { lockEmployee } from '../../common/auth/staff-phones';
import type { RequestUser } from '../../common/types/request-user';
import { companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { noteApprovedPhone } from '../attendance/approved-phone';
import { AuditService } from '../audit/audit.service';
import { recordLoginEvent, type LoginAction } from '../employees/hr-history';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { about } from '../hr-setup/hr-setup-changes';
import { companyOf } from './staff-logins.service';

const HOUR_MS = 3600_000;
const NOT_FOUND = { employee: 'Employee not found.', phone: 'Phone not found.' };

/** The person behind a call of the HR app, and the employee their login is linked to. */
export type PhoneUser = { companyId: string; employeeId: string; userId: string };
/** The phone their sign-in belongs to: the device id comes from the access token, never only from a header. */
export type PhoneDevice = { deviceId: string; name: string | null; appVersion: string | null };
type Decision = { event: 'PHONE_APPROVED' | 'PHONE_SIGNED_OUT'; apply: (tx: Prisma.TransactionClient, phone: StaffPhone, now: Date, employee: NonNullable<Awaited<ReturnType<typeof lockEmployee>>>) => Promise<void> };

/**
 * One phone per person. The first phone of a login is approved by itself; any other one waits for the Owner or HR, and the
 * person can use everything meanwhile, unless the company accepts new phones (NEW_PHONE in company-rules.ts). Every change
 * holds the employee's row, so two at once never approve two phones (a unique index holds that too).
 *
 * The phones are forgotten when the login is taken off the employee: see forgetPhones and its callers.
 */
@Injectable()
export class StaffPhonesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /**
   * Notes the phone of a call and says how it stands. Null when the login was taken off the employee a moment ago.
   * Throws PHONE_SIGNED_OUT for a phone that was removed and has no sign-in made after that.
   */
  async seen(who: PhoneUser, device: PhoneDevice): Promise<StaffPhoneState | null> {
    const now = new Date();
    const known = await this.prisma.staffPhone.findUnique({ where: { companyId_employeeId_deviceId: { companyId: who.companyId, employeeId: who.employeeId, deviceId: device.deviceId } } });
    if (known && known.state !== StaffPhoneState.REMOVED) {
      await this.stillUsed(known, device, now);
      return known.state;
    }
    const noted = await this.prisma.$transaction((tx) => this.note(tx, who, device, now));
    if (!noted) return null;
    for (const event of noted.events) await this.audit.log({ companyId: who.companyId, userId: who.userId, ...auditLine(event, who.employeeId, noted.name, device.name) });
    return noted.state;
  }

  private async stillUsed(phone: StaffPhone, device: PhoneDevice, now: Date) {
    if (now.getTime() - phone.lastSeenAt.getTime() < HOUR_MS) return;
    await this.prisma.staffPhone.updateMany({
      where: { id: phone.id, lastSeenAt: phone.lastSeenAt },
      data: { lastSeenAt: now, deviceName: device.name ?? phone.deviceName, appVersion: device.appVersion ?? phone.appVersion },
    });
  }

  private async note(tx: Prisma.TransactionClient, who: PhoneUser, device: PhoneDevice, now: Date): Promise<{ state: StaffPhoneState; name: string; events: LoginAction[] } | null> {
    const { companyId, employeeId, userId } = who;
    const employee = await lockEmployee(tx, companyId, employeeId);
    if (employee?.userId !== userId) return null;
    const phones = await tx.staffPhone.findMany({ where: { companyId, employeeId }, select: { id: true, deviceId: true, state: true, removedAt: true, forgottenAt: true } });
    const known = phones.find((phone) => phone.deviceId === device.deviceId);
    // A call at the same moment was faster.
    if (known && known.state !== StaffPhoneState.REMOVED) return { state: known.state, name: employee.name, events: [] };
    if (!(await this.isSignedIn(tx, who, device.deviceId, known?.removedAt ?? null, now))) throw signInEnded('PHONE_SIGNED_OUT');

    const isFirst = phones.every(({ forgottenAt }) => forgottenAt);
    const state = isFirst ? StaffPhoneState.APPROVED : StaffPhoneState.WAITING;
    const seen = { state, userId, deviceName: device.name, appVersion: device.appVersion, lastSeenAt: now };
    const phone = known
      ? await tx.staffPhone.update({ where: { id: known.id }, data: { ...seen, decidedAt: null, decidedById: null, removedAt: null, forgottenAt: null, ...(known.forgottenAt && { firstSeenAt: now }) } })
      : await tx.staffPhone.create({ data: { ...seen, companyId, employeeId, deviceId: device.deviceId, firstSeenAt: now } });
    // It can have waited for approval before the login was reset.
    if (state === StaffPhoneState.APPROVED) await noteApprovedPhone(tx, { companyId, employeeId, deviceId: device.deviceId }, now);
    await recordLoginEvent(tx, { companyId, actorId: userId, employeeId, action: 'PHONE_NEW' });
    if (state === StaffPhoneState.APPROVED || known || !(await this.isAccepted(tx, who, employee, now))) return { state, name: employee.name, events: ['PHONE_NEW'] };

    await this.makeApproved(tx, phone, now, userId);
    await recordLoginEvent(tx, { companyId, actorId: userId, employeeId, action: 'PHONE_APPROVED', changes: [about('setting', 'NEW_PHONE')] });
    return { state: StaffPhoneState.APPROVED, name: employee.name, events: ['PHONE_NEW', 'PHONE_APPROVED'] };
  }

  /**
   * Whether the company accepts a phone it has never seen today, without anybody pressing Approve. For a login that sees
   * salaries, and for somebody whose pay is hidden, it never does.
   */
  private async isAccepted(tx: Prisma.TransactionClient, { companyId, userId }: PhoneUser, employee: { payHiddenAt: Date | null }, now: Date): Promise<boolean> {
    if (ruleOn(await loadCompanyRules(tx, companyId), 'NEW_PHONE', await companyToday(tx, companyId, now)) !== 'ACCEPT') return false;
    if (employee.payHiddenAt || (await isHiddenLogin(tx, companyId, userId))) return false;
    const place = await placeIn(tx, companyId, userId);
    return place?.status === MembershipStatus.ACTIVE && !seesPayIn(place);
  }

  /** The phone in use until now is signed out. */
  private async makeApproved(tx: Prisma.TransactionClient, phone: StaffPhone, now: Date, decidedById: string) {
    const { companyId, employeeId } = phone;
    const old = await tx.staffPhone.findFirst({ where: { companyId, employeeId, state: StaffPhoneState.APPROVED } });
    if (old) await this.remove(tx, old, now, null);
    await tx.staffPhone.update({ where: { id: phone.id }, data: { state: StaffPhoneState.APPROVED, decidedAt: now, decidedById } });
    await noteApprovedPhone(tx, phone, now);
  }

  /**
   * An access token outlives its sign-in by some minutes, so a phone is noted only with a live sign-in behind it. A
   * removed one needs a sign-in made after that, in this company: changing the company on an older one does not count.
   */
  private async isSignedIn(tx: Prisma.TransactionClient, who: PhoneUser, deviceId: string, removedAt: Date | null, now: Date): Promise<boolean> {
    const session = await tx.session.findFirst({
      where: {
        userId: who.userId, client: HR_APP_CLIENT, deviceId, revokedAt: null, expiresAt: { gt: now },
        ...(removedAt ? { activeCompanyId: who.companyId, createdAt: { gt: removedAt } } : {}),
      },
      select: { id: true },
    });
    return Boolean(session);
  }

  /** For the website: no device id, no version. */
  async list(actor: RequestUser, employeeId: string) {
    const companyId = companyOf(actor);
    const employee = await this.prisma.employee.findFirst({
      where: { id: employeeId, companyId },
      select: { staffPhones: { where: { forgottenAt: null }, orderBy: [{ state: 'asc' }, { lastSeenAt: 'desc' }], include: { decidedBy: { select: { name: true } } } } },
    });
    if (!employee) throw new NotFoundException(NOT_FOUND.employee);
    return employee.staffPhones.map((phone) => ({
      id: phone.id, name: phone.deviceName, state: phone.state, firstSeenAt: phone.firstSeenAt, lastSeenAt: phone.lastSeenAt,
      decidedAt: phone.decidedAt, decidedBy: phone.decidedBy?.name ?? null,
    }));
  }

  /** The phone in use until now is signed out. Not for an Admin: a new phone could be somebody else's. */
  async approve(actor: RequestUser, employeeId: string, phoneId: string) {
    const companyId = companyOf(actor);
    // HR has its mark only in a company with an HR role, so the switch need not be asked.
    if (actor.role !== RoleName.OWNER && !actor.isHr) throw new ForbiddenException('Only the Owner and HR can approve a phone.');
    return this.decide(actor, companyId, employeeId, phoneId, {
      event: 'PHONE_APPROVED',
      apply: async (tx, phone, now, employee) => {
        assertPayShown(actor, employee);
        new HrRules(actor, true).assertNotOwn({ id: phone.employeeId, userId: phone.userId });
        await assertMayTouchLogin(tx, actor, phone.userId);
        if (phone.state === StaffPhoneState.APPROVED) throw new ConflictException('This phone is already approved.');
        if (phone.state === StaffPhoneState.REMOVED) throw new ConflictException('This phone was signed out. The person must sign in on it again first.');
        await this.makeApproved(tx, phone, now, actor.id);
      },
    });
  }

  async signOut(actor: RequestUser, employeeId: string, phoneId: string) {
    return this.decide(actor, companyOf(actor), employeeId, phoneId, {
      event: 'PHONE_SIGNED_OUT',
      apply: async (tx, phone, now) => {
        if (phone.state === StaffPhoneState.REMOVED) throw new ConflictException('This phone is already signed out.');
        await this.remove(tx, phone, now, actor.id);
      },
    });
  }

  private async decide(actor: RequestUser, companyId: string, employeeId: string, phoneId: string, { event, apply }: Decision) {
    const done = await this.prisma.$transaction(async (tx) => {
      const employee = await lockEmployee(tx, companyId, employeeId);
      if (!employee) throw new NotFoundException(NOT_FOUND.employee);
      const phone = await tx.staffPhone.findFirst({ where: { id: phoneId, companyId, employeeId } });
      if (!phone) throw new NotFoundException(NOT_FOUND.phone);
      await apply(tx, phone, new Date(), employee);
      // By the field a phone that waited for approval can be told from the one in use.
      const field = phone.state === StaffPhoneState.WAITING ? 'newPhone' : 'phone';
      await recordLoginEvent(tx, { companyId, actorId: actor.id, employeeId, action: event, changes: [{ field, from: null, to: phone.deviceName }] });
      return { employee, phone };
    });
    await this.audit.logTenant(actor, auditLine(event, employeeId, done.employee.name, done.phone.deviceName));
    return { ok: true };
  }

  /** Ends the phone's HR app sign-in in this company. One that works in another company at the moment goes on. */
  private async remove(tx: Prisma.TransactionClient, phone: StaffPhone, now: Date, decidedById: string | null) {
    await tx.staffPhone.update({ where: { id: phone.id }, data: { state: StaffPhoneState.REMOVED, removedAt: now, decidedAt: decidedById ? now : null, decidedById } });
    await endSessionsIn(tx, phone.userId, phone.companyId, true, { client: HR_APP_CLIENT, deviceId: phone.deviceId });
  }
}

const auditLine = (event: string, employeeId: string, name: string, phone: string | null) =>
  ({ action: AuditAction.UPDATE, entityType: 'STAFF_LOGIN', entityId: employeeId, newValues: { event, name, device: phone } });
