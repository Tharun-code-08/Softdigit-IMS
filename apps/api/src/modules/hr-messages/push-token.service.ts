import { Injectable } from '@nestjs/common';
import { HR_APP_CLIENT } from '../../common/auth/app-session';
import { signInEnded } from '../../common/auth/hr-app-refusals';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { nextAt } from '../../common/utils/night';
import { PrismaService } from '../../prisma/prisma.service';
import { MeService, type Headers, type Me } from '../attendance/me.service';
import { isTaken } from '../employees/employee-number';
import { MORNING } from './my-notices';

/** Where a phone with the HR app gets its pushes. The phone and the sign-in come from the access token, never from the body. */
@Injectable()
export class PushTokenService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly me: MeService,
  ) {}

  /** Also while the company has no pushes: the phone is known then when they are switched on. */
  async keep(user: RequestUser, headers: Headers, token: string): Promise<void> {
    const me = await this.me.get(user, headers);
    const now = new Date();
    // The access token outlives its sign-in by some minutes.
    const session = await this.prisma.session.findFirst({
      where: { id: user.sessionId, userId: me.userId, client: HR_APP_CLIENT, deviceId: me.deviceId, activeCompanyId: me.companyId, revokedAt: null, expiresAt: { gt: now } },
      orderBy: { createdAt: 'desc' }, select: { id: true },
    });
    if (!session) throw signInEnded('SIGNED_OUT');
    try {
      await this.write(me, session.id, token, now);
    } catch (error) {
      // Somebody else signed in on the phone at the same moment. The last one has it.
      if (!isTaken(error)) throw error;
      await this.write(me, session.id, token, now);
    }
  }

  async forget(user: RequestUser, headers: Headers): Promise<void> {
    const { userId, deviceId } = await this.me.get(user, headers);
    await TenantContext.runWithSystemAccess(() => this.prisma.hrPushPhone.deleteMany({ where: { session: { userId, client: HR_APP_CLIENT, deviceId } } }));
  }

  /**
   * With system access: whoever had the phone before can work in another company. After a change of the company the sign-in
   * starts again, like a phone that has just been added: it hears of what is new from then on.
   */
  private async write({ companyId, employeeId, timeZone }: Me, sessionId: string, token: string, now: Date): Promise<void> {
    await TenantContext.runWithSystemAccess(() =>
      this.prisma.$transaction([
        this.prisma.hrPushPhone.deleteMany({ where: { OR: [{ token, sessionId: { not: sessionId } }, { sessionId, NOT: { companyId, employeeId } }] } }),
        this.prisma.hrPushPhone.upsert({
          where: { sessionId }, update: { token },
          create: { sessionId, companyId, employeeId, token, registeredAt: now, lookedAt: now, lookAgainAt: nextAt(MORNING, now, timeZone) },
        }),
      ]),
    );
  }
}
