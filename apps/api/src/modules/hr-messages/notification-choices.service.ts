import { BadRequestException, Injectable } from '@nestjs/common';
import type { HrNotificationTopic } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PrismaService } from '../../prisma/prisma.service';
import { MeService, type Headers } from '../attendance/me.service';
import type { NotificationChoicesDto } from './notification-choices.dto';
import { TOPICS } from './notification-topics';

const isTopic = (value: string): value is HrNotificationTopic => (TOPICS as string[]).includes(value);

/** What the phone of a person tells them. They belong to the person in this company and not to one phone. */
@Injectable()
export class NotificationChoicesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
  ) {}

  async get(user: RequestUser, headers: Headers): Promise<NotificationChoicesDto> {
    const { employeeId } = await this.me.get(user, headers);
    return this.of(employeeId);
  }

  /** Safe to send twice: it says how the switch stands and does not turn it. */
  async choose(user: RequestUser, headers: Headers, topic: string, isOn: boolean): Promise<NotificationChoicesDto> {
    const { companyId, employeeId } = await this.me.get(user, headers);
    if (!isTopic(topic)) throw new BadRequestException({ code: 'BAD_REQUEST', message: 'Choose one of the notifications in the list.', details: { field: 'topic' } });
    if (isOn) await this.prisma.hrSilentTopic.deleteMany({ where: { companyId, employeeId, topic } });
    else await this.prisma.hrSilentTopic.createMany({ data: [{ companyId, employeeId, topic }], skipDuplicates: true });
    return this.of(employeeId);
  }

  private async of(employeeId: string): Promise<NotificationChoicesDto> {
    const silent = new Set((await this.prisma.hrSilentTopic.findMany({ where: { employeeId }, select: { topic: true } })).map(({ topic }) => topic));
    return { on: TOPICS.filter((topic) => !silent.has(topic)) };
  }
}
