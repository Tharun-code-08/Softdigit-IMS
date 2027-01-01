import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateIf } from 'class-validator';
import { HrSetupAnswer } from '../../hr-setup/hr-setup.dto';
import { NO_SHOP } from '../../hr-setup/roster.dto';
import type { Costs, Register } from './pay-reports';

const A_MONTH = /^20\d{2}-(0[1-9]|1[0-2])$/;
const MONTH = { message: 'Choose a month like 2027-01.' };
const SEARCH = { message: 'Search for at most 100 letters.' };
/** A PDF has no room for a column for each line. */
export const PAY_FORMATS = ['xlsx', 'csv'] as const;

export class PayReportDto {
  @ApiProperty({ example: '2027-01', description: 'The first salary month' })
  @Matches(A_MONTH, MONTH)
  from!: string;

  @ApiProperty({ example: '2027-03', description: 'The last one, included. At most 12 months' })
  @Matches(A_MONTH, MONTH)
  to!: string;

  @ApiPropertyOptional({ description: 'Only people whose home shop this was at the end of the month; "none": people without a shop' })
  @ValidateIf((_, value) => value !== undefined && value !== NO_SHOP)
  @IsUUID(undefined, { message: 'Choose a shop from the list, or "none".' })
  shopId?: string;
}

export class PayReportFileDto extends PayReportDto {
  @ApiProperty({ enum: PAY_FORMATS })
  @IsIn(PAY_FORMATS, { message: 'Choose xlsx or csv.' })
  format!: (typeof PAY_FORMATS)[number];

  @ApiPropertyOptional({ description: 'For the salary register: only people with this in their name or employee number', maxLength: 100 })
  @IsOptional()
  @IsString(SEARCH)
  @MaxLength(100, SEARCH)
  search?: string;
}

export class PayReportAboutDto {
  @ApiProperty({ type: 'integer', description: "People of these months who are in the Owner's run and not in the report. Always 0 for the Owner" })
  inOwnersRun!: number;

  @ApiPropertyOptional({ description: 'Only for the Owner: whether pay is in the report that nobody else sees, of an own run or of somebody whose pay is hidden. Left out for everybody else, whose reports never have any' })
  holdsHidden?: boolean;
}

export class RegisterAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: Object, description: 'columns: { type, name }[]; rows: a payslip each, with an amount or null for each column, and what the company paid on top, null for a month of the older payroll; withoutCompanyPart: how many of those; totals' })
  data!: Register;

  @ApiProperty({ type: PayReportAboutDto })
  meta!: PayReportAboutDto;
}

export class CostsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: Object, description: 'rows: a shop each, null where nobody knows what the company paid on top; withoutCompanyPart: how many payslips are of the older payroll; adminCharge: that for PF of the whole company, null for one shop, when it would tell the pay of somebody hidden, and when only the older payroll paid these months; total' })
  data!: Costs;

  @ApiProperty({ type: PayReportAboutDto })
  meta!: PayReportAboutDto;
}
