import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { SubscriptionStatus } from '@prisma/client';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { FirebasePushClient, readFirebaseKey } from './firebase-push.client';

/** Whether pushes go out to the HR app. The job that sends them and the start call of the app both ask here, so they never differ. */
@Injectable()
export class HrPushSwitch {
  /** Null: this server has no key that can be used, and nothing is sent. */
  readonly firebase: Pick<FirebasePushClient, 'send'> | null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    config: ConfigService,
  ) {
    this.firebase = clientFrom(config.get<string>('HR_PUSH_FIREBASE_KEY'));
  }

  /** The same companies in which HR and the Owner are told what waits: with the switch on, and not on an ended plan. */
  async isOnIn(companyId: string): Promise<boolean> {
    if (!this.firebase || !(await this.flags.isEnabled(companyId, 'hr-messages'))) return false;
    return (await this.prisma.company.count({ where: { id: companyId, isActive: true, subscriptionStatus: SubscriptionStatus.ACTIVE } })) > 0;
  }
}

function clientFrom(key: string | undefined): FirebasePushClient | null {
  if (!key?.trim()) return null;
  try {
    return new FirebasePushClient(readFirebaseKey(key));
  } catch (error) {
    new Logger(HrPushSwitch.name).error(`No pushes go to the HR app, because HR_PUSH_FIREBASE_KEY cannot be used. ${(error as Error).message}`);
    return null;
  }
}
