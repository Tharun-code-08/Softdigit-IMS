import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { deviceOf } from '../hr-app/hr-app-device';
import { workingPeriod } from '../hr-setup/roster-day';
import { StaffPhonesService } from '../staff-logins/staff-phones.service';
import { notAnEmployee, noTeam } from './punch-refusals';

export type Headers = Record<string, string | string[] | undefined>;
/** The employee behind a login, the phone in their hand, and the clock of the company. */
export type Me = { companyId: string; employeeId: string; userId: string; deviceId: string; timeZone: string };

/** Who asks, for every address under /hr/me: the employee always comes from the login and never from the address or the body. */
@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly phones: StaffPhonesService,
  ) {}

  /** Null for a login that is not linked. Throws for anything but the HR app on the phone of the token, and for a phone that was signed out. */
  async find(user: RequestUser, headers: Headers): Promise<Me | null> {
    const device = deviceOf(user, headers);
    const companyId = requireCompanyId(user);
    const employee = await this.prisma.employee.findFirst({ where: { companyId, userId: user.id }, select: { id: true } });
    const phone = employee && (await this.phones.seen({ companyId, employeeId: employee.id, userId: user.id }, device));
    if (!employee || !phone) return null;
    return { companyId, employeeId: employee.id, userId: user.id, deviceId: device.deviceId, timeZone: await companyTimeZone(this.prisma, companyId) };
  }

  /**
   * For every address about a team. A login with other rights goes on after the own last working day, but not with the team, as the
   * start call says it. Null without an employee record, as an Owner can be.
   */
  async forTeam(user: RequestUser, headers: Headers): Promise<Me | null> {
    const me = await this.find(user, headers);
    const companyId = requireCompanyId(user);
    const own = await this.prisma.employee.findMany({
      where: { companyId, OR: [{ userId: user.id }, ...(user.ownEmployeeId ? [{ id: user.ownEmployeeId }] : [])] }, select: { joiningDate: true, exitDate: true, status: true, isActive: true },
    });
    const today = await companyToday(this.prisma, companyId);
    if (own.length && own.every((person) => !workingPeriod(person, today, null))) throw noTeam();
    return me;
  }

  async get(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.find(user, headers);
    if (!me) throw notAnEmployee();
    return me;
  }
}
