import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmployeeStatus, MembershipStatus, Prisma, RoleName } from '@prisma/client';
import { hrAppMinVersion } from '../../common/auth/app-version';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { businessDate } from '../../common/utils/business-date';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { addDays, loadDays } from '../attendance/person-days';
import { StaffJoinService } from '../auth/staff-join.service';
import { FaceStates } from '../hr-face/face-state.service';
import { HrPushSwitch } from '../hr-messages/hr-push-switch.service';
import { MyNoticeService } from '../hr-notice/my-notice.service';
import { teamApprovals } from '../hr-leave/team-approvals';
import { ruleOn } from '../hr-settings/company-rules';
import { loadCompanyRules } from '../hr-settings/company-rules.loader';
import { hrContact } from '../hr-settings/hr-contact';
import { workingPeriod } from '../hr-setup/roster-day';
import { firstPayMonth } from '../payroll/setup/setup.loader';
import { StaffPhonesService } from '../staff-logins/staff-phones.service';
import { deviceOf } from './hr-app-device';
import type { HrAppStartDto } from './hr-app.dto';
import { shownPhone } from './my-profile';

const EMPLOYEE = {
  id: true, employeeCode: true, name: true, designation: true, joiningDate: true, exitDate: true, status: true, isActive: true,
  department: { select: { name: true } },
  shop: { select: { id: true, shopName: true, hrRules: { select: { attendanceFrom: true } } } },
} satisfies Prisma.EmployeeSelect;
type EmployeeRow = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE }>;

/** Each becomes true when the part exists and the company switched it on. */
const PARTS = { attendance: false, leave: false, permission: false, payslips: false, team: false, messages: false, push: false };

@Injectable()
export class HrAppService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly staffJoin: StaffJoinService,
    private readonly phones: StaffPhonesService,
    private readonly flags: FeatureFlagsService,
    private readonly notice: MyNoticeService,
    private readonly pushes: HrPushSwitch,
    private readonly faces: FaceStates,
  ) {}

  async start(user: RequestUser, headers: Record<string, string | string[] | undefined>): Promise<HrAppStartDto> {
    const device = deviceOf(user, headers);
    const companyId = requireCompanyId(user);
    const row = await this.prisma.employee.findFirst({ where: { companyId, userId: user.id }, select: EMPLOYEE });
    // Before anything else: a phone that was signed out gets no answer.
    const state = row && (await this.phones.seen({ companyId, employeeId: row.id, userId: user.id }, device));
    // Without a state the login was taken off the employee between the two reads.
    const employee = state ? row : null;
    const [person, timeZone, invitations, leads, contact] = await Promise.all([
      this.personOf(user.id),
      companyTimeZone(this.prisma, companyId),
      this.staffJoin.invitationsFor(user),
      employee ? this.leadsOf(companyId, employee.id) : 0,
      this.contactOf(companyId),
    ]);
    const access = accessOf(user);
    const attendance = employee !== null && (await this.hasAttendance(companyId, employee, timeZone));
    const leave = await this.leaveOf(user, companyId, employee, leads, timeZone);
    const companies = person.memberships.map((m) => ({ id: m.companyId, name: m.company.companyName, active: m.companyId === companyId }));
    return {
      serverTime: new Date().toISOString(),
      app: { minVersion: hrAppMinVersion(this.config) },
      person: { id: user.id, name: person.name, phone: person.phoneE164 && shownPhone(person.phoneE164), role: user.role },
      company: { id: companyId, name: companies.find((c) => c.active)?.name ?? '', timeZone },
      access,
      companies,
      invitations,
      employee: employee && employeeAnswer(employee, leads),
      phone: state ? { state } : null,
      hrContact: contact && { name: contact.name },
      parts: {
        ...PARTS,
        attendance,
        leave: leave.isOn,
        permission: leave.hasPermission,
        team: await this.hasTeam(user, companyId, employee, leads, timeZone),
        messages: employee !== null && (await this.flags.isEnabled(companyId, 'hr-messages')),
        push: employee !== null && access.state === 'OPEN' && (await this.pushes.isOnIn(companyId)),
        // They close with the last working day, and their addresses answer nothing then.
        payslips: employee !== null && access.state === 'OPEN' && (await this.hasPayslips(companyId, timeZone)),
      },
      approvals: leave.approvals,
      notice: employee && (await this.notice.onStart(companyId, employee.id, timeZone)),
      face: employee && attendance && access.state === 'OPEN' ? await this.faces.of({ companyId, employeeId: employee.id, timeZone }) : null,
    };
  }

  /** The person's companies lie outside the active one, so this is read with system access. */
  private personOf(userId: string) {
    return TenantContext.runWithSystemAccess(() =>
      this.prisma.user.findUniqueOrThrow({
        where: { id: userId },
        select: {
          name: true, phoneE164: true,
          memberships: { where: { status: MembershipStatus.ACTIVE }, orderBy: { joinedAt: 'asc' }, select: { companyId: true, company: { select: { companyName: true } } } },
        },
      }),
    );
  }

  /**
   * Works here today or later, in a shop whose first day of attendance is set. Without a shop any shop of the company counts, as for a check-in.
   * The day after the last working day: for as long as its check-out is still taken, as after a night shift.
   */
  private async hasAttendance(companyId: string, employee: EmployeeRow, timeZone: string): Promise<boolean> {
    const now = new Date();
    const today = businessDate(now, timeZone);
    const yesterday = addDays(today, -1);
    const worksHere = workingPeriod(employee, today, null) !== null;
    if (!worksHere && !workingPeriod(employee, yesterday, null)) return false;
    if (!(await this.flags.isEnabled(companyId, 'hr-attendance'))) return false;
    if (!worksHere) {
      const people = await loadDays(this.prisma, { companyId, employeeIds: [employee.id], from: yesterday, to: yesterday, now, timeZone });
      const until = people.get(employee.id)?.days[0]?.checkOutUntil;
      return until ? now <= new Date(until) : false;
    }
    if (employee.shop) return Boolean(employee.shop.hrRules?.attendanceFrom);
    return this.someShopHasAttendance(companyId);
  }

  /** Where their people are today, GET /hr/team/today: for whoever leads somebody, and for an Owner. Not after the last day. */
  private async hasTeam(user: RequestUser, companyId: string, employee: EmployeeRow | null, leads: number, timeZone: string): Promise<boolean> {
    if (!leads && user.role !== RoleName.OWNER) return false;
    if (employee && !workingPeriod(employee, businessDate(new Date(), timeZone), null)) return false;
    return (await this.flags.isEnabled(companyId, 'hr-attendance')) && this.someShopHasAttendance(companyId);
  }

  private async someShopHasAttendance(companyId: string): Promise<boolean> {
    return (await this.prisma.hrShopRules.count({ where: { companyId, attendanceFrom: { not: null } } })) > 0;
  }

  /** From the first day of the first month of the new payroll on. */
  private async hasPayslips(companyId: string, timeZone: string): Promise<boolean> {
    if (!(await this.flags.isEnabled(companyId, 'hr-payroll'))) return false;
    const firstMonth = await firstPayMonth(this.prisma, companyId);
    return firstMonth !== null && firstMonth <= businessDate(new Date(), timeZone);
  }

  /** Leave and permission. The part of leave needs its first day, and both need somebody who works here today or later. What others ask for can wait for somebody before that day too. */
  private async leaveOf(user: RequestUser, companyId: string, employee: EmployeeRow | null, leads: number, timeZone: string): Promise<{ isOn: boolean; hasPermission: boolean; approvals: HrAppStartDto['approvals'] }> {
    if (!(await this.flags.isEnabled(companyId, 'hr-leave'))) return { isOn: false, hasPermission: false, approvals: null };
    const [settings, today, hasPermission] = [await loadCompanyRules(this.prisma, companyId), businessDate(new Date(), timeZone), await this.flags.isEnabled(companyId, 'hr-permission')];
    const worksHere = employee !== null && workingPeriod(employee, today, null) !== null;
    return {
      isOn: worksHere && ruleOn(settings, 'LEAVE_FROM', today) !== null, hasPermission: worksHere && hasPermission,
      approvals: await teamApprovals(this.prisma, { companyId, userId: user.id, isOwner: user.role === RoleName.OWNER, leads, hasPermission }, settings, today),
    };
  }

  private async contactOf(companyId: string) {
    return (await this.flags.isEnabled(companyId, 'hr-people')) ? hrContact(this.prisma, companyId) : null;
  }

  private leadsOf(companyId: string, employeeId: string) {
    return this.prisma.employee.count({ where: { companyId, reportsToId: employeeId, isActive: true, status: { not: EmployeeStatus.EXITED } } });
  }
}

const accessOf = ({ workEndedAt, sendsUntil }: RequestUser): HrAppStartDto['access'] =>
  workEndedAt && sendsUntil && workEndedAt <= new Date() ? { state: 'ENDED', sendUntil: sendsUntil.toISOString() } : { state: 'OPEN', sendUntil: null };

function employeeAnswer(employee: EmployeeRow, leads: number): HrAppStartDto['employee'] {
  return {
    id: employee.id, code: employee.employeeCode, name: employee.name, designation: employee.designation,
    department: employee.department?.name ?? null,
    shop: employee.shop && { id: employee.shop.id, name: employee.shop.shopName },
    joiningDate: employee.joiningDate?.toISOString().slice(0, 10) ?? null,
    leads,
  };
}
