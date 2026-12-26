import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsUUID, Matches, ValidateNested } from 'class-validator';
import { HrSetupAnswer } from '../../hr-setup/hr-setup.dto';
import type { CompanyPart } from '../month/company-part';
import type { LineDetail } from '../month/month-lines';
import { A_MONTH, MONTH, NumberText } from '../month/pay-inputs.dto';
import { NUMBER_KINDS, type NumberKind } from '../month/typed-inputs';

const AGAIN = { message: 'Load the page again.' };
/** Each of the five numbers for so many people as a company can have. */
const MOST_NUMBERS = 2_500;

class TrialNumberDto {
  @ApiProperty({ format: 'uuid' })
  @IsUUID(undefined, AGAIN)
  employeeId!: string;

  @ApiProperty({ enum: NUMBER_KINDS })
  @IsIn(NUMBER_KINDS, AGAIN)
  kind!: NumberKind;

  @ApiProperty({ description: 'Days in halves, holidays whole, hours with at most two decimals, as a text', example: '176' })
  @NumberText()
  number!: string;
}

export class WorkOutTrialDto {
  @ApiProperty({ description: 'A month before the first one of the new payroll', example: '2026-12' })
  @Matches(A_MONTH, MONTH)
  month!: string;

  @ApiProperty({ type: [TrialNumberDto], maxItems: MOST_NUMBERS, description: 'What is typed on the page. It is used for this calculation and not kept' })
  @IsArray(AGAIN)
  @ArrayMaxSize(MOST_NUMBERS, AGAIN)
  @ValidateNested({ each: true })
  @Type(() => TrialNumberDto)
  numbers!: TrialNumberDto[];
}

class TrialSumsDto {
  @ApiProperty({ example: '18000.00' })
  gross!: string;

  @ApiProperty({ example: '2295.00' })
  deductions!: string;

  @ApiProperty({ example: '15705.00' })
  net!: string;
}

class TrialLineDto {
  @ApiProperty({ example: 'PF' })
  name!: string;

  @ApiProperty({ enum: ['EARNING', 'DEDUCTION'] })
  type!: 'EARNING' | 'DEDUCTION';

  @ApiProperty({ example: '2160.00' })
  amount!: string;

  @ApiProperty({ type: 'object', additionalProperties: true, nullable: true, description: 'How it was worked out, as on a payslip' })
  detail!: LineDetail | null;
}

class TrialPayslipDto extends TrialSumsDto {
  @ApiProperty({ type: [TrialLineDto] })
  lines!: TrialLineDto[];
}

class TrialSaidDto {
  @ApiProperty({ example: 'NOT_DECIDED' })
  code!: string;

  @ApiProperty({ example: 'Not decided yet. Worked out without ESI.' })
  text!: string;

  @ApiProperty({ description: 'The page where it is put right' })
  link!: string;
}

class TrialEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty()
  name!: string;

  @ApiProperty()
  employeeCode!: string;
}

export class TrialPersonDto {
  @ApiProperty({ type: TrialEmployeeDto })
  employee!: TrialEmployeeDto;

  @ApiProperty({ description: 'On how many days of the month the payroll pays this person' })
  employedDays!: number;

  @ApiProperty({ enum: NUMBER_KINDS, isArray: true, description: 'The numbers that can be typed for this person' })
  takes!: NumberKind[];

  @ApiProperty({ type: [TrialSaidDto], description: 'What is open, and how it was worked out all the same' })
  said!: TrialSaidDto[];

  @ApiProperty({ type: TrialPayslipDto, nullable: true, description: 'Null: something has to be put right first, and `said` has it' })
  now!: TrialPayslipDto | null;

  @ApiProperty({ type: TrialSumsDto, nullable: true, description: 'The payslip in the run of before. Null without one' })
  before!: TrialSumsDto | null;

  @ApiProperty({ type: String, nullable: true, example: '-495.00', description: 'How much more the net pay is; below zero: less. Null unless both are there' })
  difference!: string | null;

  @ApiProperty({ type: [String], example: ['PF ₹2,160, not in the run of before'], description: 'Where the difference comes from, the biggest first' })
  causes!: string[];
}

class TrialEmployerDto implements CompanyPart {
  @ApiProperty()
  pf!: string;

  @ApiProperty()
  pension!: string;

  @ApiProperty()
  insurance!: string;

  @ApiProperty()
  esi!: string;

  @ApiProperty()
  missedPf!: string;

  @ApiProperty({ description: 'The admin charge for PF' })
  pfAdmin!: string;

  @ApiProperty({ description: 'All of these together' })
  total!: string;
}

class TrialTotalsDto {
  @ApiProperty({ type: TrialSumsDto })
  now!: TrialSumsDto;

  @ApiProperty({ type: TrialSumsDto, nullable: true, description: 'Null without a run of before' })
  before!: TrialSumsDto | null;
}

/** A month in the new way beside the run of before. Nothing of it is stored. */
export class TrialDto {
  @ApiProperty({ example: '2026-12' })
  month!: string;

  @ApiProperty({ type: [String], description: 'What holds for the whole company', example: ['Worked out without PF and ESI.'] })
  notes!: string[];

  @ApiProperty({ description: 'Whether there is a run of before with payslips to compare with' })
  hasRun!: boolean;

  @ApiProperty({ description: 'People who are left out, because only the Owner sees their pay. 0 for the Owner' })
  ownerOnlyCount!: number;

  @ApiProperty({ type: TrialEmployerDto, description: 'What the company pays on top' })
  employer!: TrialEmployerDto;

  @ApiProperty({ type: TrialTotalsDto })
  totals!: TrialTotalsDto;

  @ApiProperty({ type: [TrialPersonDto], description: 'By name' })
  people!: TrialPersonDto[];
}

export class TrialAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: TrialDto })
  data!: TrialDto;
}
