import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { type Prisma } from '@prisma/client';
import { companyToday } from '../../common/utils/tenant-today';
import { FeatureFlagsService } from '../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../prisma/prisma.service';
import { formatDay } from '../payroll/pay-lines';
import { bankYesMissing } from './notice-refusals';
import { bankAnswer, noticeInForce } from './notice-state';

type Db = Pick<Prisma.TransactionClient, 'hrNotice' | 'hrNoticeAnswer' | 'tenantRegionalSettings'>;

/** Whether a bank account may be written down: the person says yes to the present bank text first. Emptying it is always allowed. */
@Injectable()
export class BankYes {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly config: ConfigService,
  ) {}

  /** Ask before a transaction starts: the switch is read outside it. From the day in the settings on nobody is asked. */
  async isNeeded(companyId: string): Promise<boolean> {
    if (!(await this.flags.isEnabled(companyId, 'hr-notice'))) return false;
    return formatDay(await companyToday(this.prisma, companyId)) < String(this.config.get('HR_BANK_YES_UNTIL') || '2027-05-13');
  }

  async assertGiven(tx: Db, companyId: string, employeeId: string): Promise<void> {
    const refusal = await whyNot(tx, companyId, employeeId);
    if (refusal) throw refusal;
  }

  async isGiven(db: Db, companyId: string, employeeId: string): Promise<boolean> {
    return !(await whyNot(db, companyId, employeeId));
  }
}

/** Without a notice in force nobody can have said yes. */
async function whyNot(db: Db, companyId: string, employeeId: string) {
  const notice = await noticeInForce(db, companyId, await companyToday(db, companyId));
  if (!notice) return bankYesMissing('Publish the privacy notice first. Then record the yes of this person, and enter the account after that.');
  return (await bankAnswer(db, { companyId, employeeId }, notice.bankVersion))?.reply === 'BANK_YES' ? null : bankYesMissing();
}
