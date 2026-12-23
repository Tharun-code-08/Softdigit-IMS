import { BadRequestException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { EmployeeStatus, MembershipStatus, Prisma } from '@prisma/client';
import { HR_APP_CLIENT, readNativeClient } from '../../common/auth/app-session';
import { hrAppMinVersion, readAppVersion } from '../../common/auth/app-version';
import { maskPhone } from '../../common/otp/phone';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { StaffJoinService } from '../auth/staff-join.service';
import { StaffPhonesService, type PhoneDevice } from '../staff-logins/staff-phones.service';
import type { HrAppStartDto } from './hr-app.dto';

const EMPLOYEE = {
  id: true, employeeCode: true, name: true, designation: true, joiningDate: true,
  department: { select: { name: true } },
  shop: { select: { id: true, shopName: true } },
} satisfies Prisma.EmployeeSelect;
type EmployeeRow = Prisma.EmployeeGetPayload<{ select: typeof EMPLOYEE }>;

/** Each becomes true when the part exists and the company switched it on. */
const PARTS = { attendance: false, leave: false, permission: false, payslips: false, team: false };

@Injectable()
export class HrAppService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly staffJoin: StaffJoinService,
    private readonly phones: StaffPhonesService,
  ) {}

  async start(user: RequestUser, headers: Record<string, string | string[] | undefined>): Promise<HrAppStartDto> {
    const device = deviceOf(user, headers);
    const companyId = requireCompanyId(user);
    const row = await this.prisma.employee.findFirst({ where: { companyId, userId: user.id }, select: EMPLOYEE });
    // Before anything else: a phone that was signed out gets no answer.
    const state = row && (await this.phones.seen({ companyId, employeeId: row.id, userId: user.id }, device));
    // Without a state the login was taken off the employee between the two reads.
    const employee = state ? row : null;
    const [person, timeZone, invitations, leads] = await Promise.all([
      this.personOf(user.id),
      companyTimeZone(this.prisma, companyId),
      this.staffJoin.invitationsFor(user),
      employee ? this.leadsOf(companyId, employee.id) : 0,
    ]);
    const companies = person.memberships.map((m) => ({ id: m.companyId, name: m.company.companyName, active: m.companyId === companyId }));
    return {
      serverTime: new Date().toISOString(),
      app: { minVersion: hrAppMinVersion(this.config) },
      person: { id: user.id, name: person.name, phone: person.phoneE164 && shownNumber(person.phoneE164), role: user.role },
      company: { id: companyId, name: companies.find((c) => c.active)?.name ?? '', timeZone },
      companies,
      invitations,
      employee: employee && employeeAnswer(employee, leads),
      phone: state ? { state } : null,
      parts: { ...PARTS },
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

  private leadsOf(companyId: string, employeeId: string) {
    return this.prisma.employee.count({ where: { companyId, reportsToId: employeeId, isActive: true, status: { not: EmployeeStatus.EXITED } } });
  }
}

/** The phone the access token was given to. A token used with other headers, or from the website, is not the HR app. */
function deviceOf(user: RequestUser, headers: Record<string, string | string[] | undefined>): PhoneDevice {
  const app = readNativeClient(headers);
  if (app.client !== HR_APP_CLIENT || !app.deviceId || app.deviceId !== user.appDeviceId) throw new BadRequestException('This works in the HR app.');
  return { deviceId: app.deviceId, name: app.deviceName, appVersion: readAppVersion(headers) };
}

/** "+91 ••••• •4321" */
const shownNumber = (phoneE164: string) => maskPhone(phoneE164).replace(/^(\+91)(.{5})/, '$1 $2 ');

function employeeAnswer(employee: EmployeeRow, leads: number): HrAppStartDto['employee'] {
  return {
    id: employee.id, code: employee.employeeCode, name: employee.name, designation: employee.designation,
    department: employee.department?.name ?? null,
    shop: employee.shop && { id: employee.shop.id, name: employee.shop.shopName },
    joiningDate: employee.joiningDate?.toISOString().slice(0, 10) ?? null,
    leads,
  };
}
