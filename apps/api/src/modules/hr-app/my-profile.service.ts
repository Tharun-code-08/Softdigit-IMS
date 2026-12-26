import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { MeService, type Headers } from '../attendance/me.service';
import { notAnEmployee } from '../attendance/punch-refusals';
import { PROFILE, profileOf } from './my-profile';
import type { MyProfileDto } from './my-profile.dto';

@Injectable()
export class MyProfileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
  ) {}

  async get(user: RequestUser, headers: Headers): Promise<MyProfileDto> {
    const { companyId, employeeId, userId } = await this.me.get(user, headers);
    // With the login again: it can be taken off the employee between the two reads.
    const row = await this.prisma.employee.findFirst({ where: { id: employeeId, companyId, userId }, select: PROFILE });
    if (!row) throw notAnEmployee();
    return profileOf(row);
  }
}
