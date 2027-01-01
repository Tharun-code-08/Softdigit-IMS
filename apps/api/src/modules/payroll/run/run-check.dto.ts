import { ApiProperty } from '@nestjs/swagger';
import { HrSetupAnswer } from '../../hr-setup/hr-setup.dto';

class FindingDto {
  @ApiProperty({ example: 'NET_CHANGED' })
  code!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true, description: 'Null for a point about the company' })
  employeeId!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Null for a point about the books', example: 'Asha Rao' })
  name!: string | null;

  @ApiProperty({ example: 'Joined on 18 January 2027.' })
  text!: string;

  @ApiProperty({ type: String, nullable: true, description: 'The page where it is put right or looked at. Null: there is none in HR', example: '/hr/payroll/runs/2027-01?part=Payslips&open=…' })
  link!: string | null;

  @ApiProperty({ description: 'Another one as soon as anything about the point is. A yes counts for the point with the same one' })
  hash!: string;
}

class CheckedNameDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;
}

/** The check of a run, with what the reader may know. */
export class RunCheckDto {
  @ApiProperty({ type: String, nullable: true, description: 'As in the run: which payslips this is about. Null without payslips' })
  calculation!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'As in the run: which review this is about' })
  reviewedAt!: string | null;

  @ApiProperty({ description: 'Whether calculating now would give the same payslips' })
  upToDate!: boolean;

  @ApiProperty({ type: [FindingDto], description: 'Each stops the review. By name' })
  mustFix!: FindingDto[];

  @ApiProperty({ type: [FindingDto], description: 'Each has to be confirmed. By name' })
  lookAt!: FindingDto[];

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'The review of the newest payroll of an earlier month' })
  since!: string | null;

  @ApiProperty({ type: [CheckedNameDto], description: 'Whose pay was changed after the review that last had a payslip of them, and before that of this run' })
  salaryChanged!: CheckedNameDto[];

  @ApiProperty({ type: [CheckedNameDto], description: 'Whose pay was changed after the review of this run, so that it is not in its numbers. Empty for a draft' })
  changedAfterReview!: CheckedNameDto[];

  @ApiProperty({ type: String, nullable: true, example: '2026-12', description: 'The month before, whose payslips these are compared with. Null: its run is not finished' })
  comparedWith!: string | null;

  @ApiProperty({ type: 'integer', description: 'How many people have a bank or ID number that could not be read, and so was not compared' })
  unread!: number;
}

export class RunCheckAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: RunCheckDto })
  data!: RunCheckDto;
}
