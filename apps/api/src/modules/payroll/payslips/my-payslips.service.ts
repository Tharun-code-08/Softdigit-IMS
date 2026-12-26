import { Injectable } from '@nestjs/common';
import type { RequestUser } from '../../../common/types/request-user';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { type Headers, type Me, MeService } from '../../attendance/me.service';
import { monthText } from '../pay-months';
import { payrollOff } from '../setup/payroll-switch.guard';
import { PayslipFilesService } from './payslip-files.service';
import { payslipNotFound, payslipTakenBack } from './payslip-refusals';
import { myPayslips, type MyPayslip, myStatusOf } from './release-state';

type Place = { runId: string; month: Date };
const placeOf = (runId: string, month: string) => `${runId} ${month}`;

/** What the HR app shows a person of their own payslips. */
@Injectable()
export class MyPayslipsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly me: MeService,
    private readonly files: PayslipFilesService,
  ) {}

  async list(user: RequestUser, headers: Headers): Promise<MyPayslip[]> {
    const me = await this.open(user, headers);
    const [versions, isInRun] = await Promise.all([
      this.prisma.payslipVersion.findMany({ where: { companyId: me.companyId, employeeId: me.employeeId }, include: { file: { select: { id: true } } } }),
      this.runsOf(me),
    ]);
    return myPayslips(versions, isInRun);
  }

  /** It counts as opened with the answer, and the first time stays. */
  async pdf(user: RequestUser, headers: Headers, payslipId: string): Promise<Buffer> {
    const me = await this.open(user, headers);
    const version = await this.prisma.payslipVersion.findFirst({ where: { companyId: me.companyId, employeeId: me.employeeId, payslipId }, include: { file: { select: { id: true } } }, orderBy: { version: 'desc' } });
    const status = version && myStatusOf(version, (await this.runsOf(me))(version));
    if (!version || !status) throw payslipNotFound();
    if (status === 'BEING_CORRECTED') throw payslipTakenBack();
    const content = await this.files.read(version);
    await this.prisma.payslipVersion.updateMany({ where: { id: version.id, openedAt: null }, data: { openedAt: new Date() } });
    return content;
  }

  private async open(user: RequestUser, headers: Headers): Promise<Me> {
    const me = await this.me.get(user, headers);
    if (!(await this.flags.isEnabled(me.companyId, 'hr-payroll'))) throw payrollOff();
    return me;
  }

  /** Whether a run still has a payslip of the person for a month. Without one the person was left out of it. */
  private async runsOf({ companyId, employeeId }: Me): Promise<(place: Place) => boolean> {
    const payslips = await this.prisma.payslip.findMany({ where: { companyId, employeeId }, select: { runId: true, forYear: true, forMonth: true } });
    const places = new Set(payslips.map(({ runId, forYear, forMonth }) => placeOf(runId, `${forYear}-${String(forMonth).padStart(2, '0')}`)));
    return ({ runId, month }) => places.has(placeOf(runId, monthText(month)));
  }
}
