import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { requireCompanyId } from '../../common/utils/shop-scope';
import { companyTimeZone } from '../../common/utils/tenant-today';
import { PrismaService } from '../../prisma/prisma.service';
import { deviceOf } from '../hr-app/hr-app-device';
import { StaffPhonesService } from '../staff-logins/staff-phones.service';
import { notAnEmployee } from './punch-refusals';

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

  async get(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.find(user, headers);
    if (!me) throw notAnEmployee();
    return me;
  }
}
