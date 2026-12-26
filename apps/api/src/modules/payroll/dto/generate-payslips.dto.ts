import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type { ProblemCode } from '../month/person-month';
import type { NotCalculatedReason, PayGap } from '../run-staff';

/** Someone a run leaves out, and why. */
export class NotCalculatedDto {
  @ApiProperty()
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;

  @ApiProperty({
    enum: [
      'NO_PAY_LINES', 'HOURLY', 'LEFT_WITHOUT_LAST_DAY', 'LAST_DAY_IN_PAST', 'INPUT_DOES_NOT_FIT', 'OLD_PART', 'PART_NOT_SET', 'HOURLY_DEDUCTION', 'CHANGE_ON_FIRST', 'HOURS_MISSING',
      'NOT_DECIDED',
    ],
  })
  reason!: NotCalculatedReason | ProblemCode;

  @ApiPropertyOptional({ description: 'What has to be put right. Only in a run of the new payroll' })
  text?: string;

  @ApiPropertyOptional({ description: 'The page where it is put right. Only in a run of the new payroll' })
  link?: string;
}

/** Someone in the run who has no earning on some of their employed days. */
export class PayGapDto implements PayGap {
  @ApiProperty()
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;

  @ApiProperty({ description: 'Employed days of the month without any earning' })
  unpaidDays!: number;
}

/** Someone whose payslip was deleted because they no longer belong in the run. */
export class RemovedPayslipDto {
  @ApiProperty()
  employeeId!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;

  @ApiProperty({ description: 'How many lines typed by hand went with the payslip' })
  manualLines!: number;
}

/** What generating a run produced, so the UI can report what was built, removed and left out. */
export class GeneratePayslipsResult {
  @ApiProperty({ description: 'Payslips built or built again' })
  created!: number;

  @ApiProperty({ type: [RemovedPayslipDto] })
  removed!: RemovedPayslipDto[];

  @ApiProperty({ type: [NotCalculatedDto] })
  notCalculated!: NotCalculatedDto[];

  @ApiProperty({ type: [PayGapDto], description: 'A warning only: these people do get a payslip' })
  payGaps!: PayGapDto[];

  @ApiProperty({ description: 'People of this month whose pay only the Owner sees; they are in no run on the website. In a run of the new payroll only the Owner is told, and everybody else gets 0' })
  ownerOnlyCount!: number;

  @ApiProperty({ example: '7000.00' })
  grossTotal!: string;

  @ApiProperty({ example: '600.00' })
  deductionsTotal!: string;

  @ApiProperty({ example: '6400.00' })
  netTotal!: string;

  @ApiProperty()
  employeeCount!: number;
}
