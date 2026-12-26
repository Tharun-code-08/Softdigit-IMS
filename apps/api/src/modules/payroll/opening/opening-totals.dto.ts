import { applyDecorators } from '@nestjs/common';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsInt, IsOptional, IsString, Matches, Min, ValidateIf } from 'class-validator';
import { ImportRowDto, SaveImportDto } from '../../employee-import/employee-import.dto';
import { HrSetupAnswer } from '../../hr-setup/hr-setup.dto';
import { TOTALS_FIELDS } from './totals-check';
import type { TotalsField } from './totals-span';

const MONTH = { message: 'Choose a month like 2027-01.' };
const AMOUNT = { message: 'Type an amount such as 145000 or 145000.50.' };
const VERSION = { message: 'Reload the page and try again.' };

const IsMonth = () => Matches(/^\d{4}-\d{2}$/, MONTH);
const IsAmount = () => applyDecorators(IsString(AMOUNT), Matches(/^\d{1,12}(\.\d{1,2})?$/, AMOUNT));
const OrNull = () => ValidateIf((_, value: unknown) => value !== null);

export class TotalsMonthDto {
  @ApiProperty({ description: 'The first month of the new payroll. After the start only that one', example: '2027-01' })
  @IsMonth()
  firstMonth!: string;
}

export class OpeningTotalsQuery {
  @ApiPropertyOptional({ description: 'From 2026-10 to 12 months after this one. Without it the first month of the new payroll, or the one that Pay setup is about', example: '2027-01' })
  @IsOptional()
  @IsMonth()
  firstMonth?: string;

  @ApiPropertyOptional({ enum: ['missing'], description: 'Only people without totals' })
  @IsOptional()
  @IsIn(['missing'], { message: 'Ask for "missing", or for everybody.' })
  show?: 'missing';
}

export class SaveTotalsDto extends SaveImportDto {
  @ApiProperty({ example: '2027-01' })
  @IsMonth()
  firstMonth!: string;
}

/** Every field must be sent. What the first month does not ask for is 0, or null where null is possible. */
export class SetTotalsDto extends TotalsMonthDto {
  @ApiProperty({ example: '162000.00', description: 'The salaries of the months from April up to the one before the first month, whenever they were paid' })
  @IsAmount()
  pay!: string;

  @ApiProperty({ example: '150000.00', description: 'Of it, without bonus and gratuity' })
  @IsAmount()
  payWithoutBonus!: string;

  @ApiProperty({ example: '0' })
  @IsAmount()
  incomeTax!: string;

  @ApiProperty({ type: String, nullable: true, description: 'Of the tax year before, without bonus and gratuity. Null: not known' })
  @OrNull()
  @IsAmount()
  lastYearPay!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'Professional tax of April to September. 0: not taken yet. Null: nobody has said' })
  @OrNull()
  @IsAmount()
  ptFirstHalf!: string | null;

  @ApiProperty({ type: String, nullable: true, description: 'The same for October to March' })
  @OrNull()
  @IsAmount()
  ptSecondHalf!: string | null;

  @ApiProperty({ type: 'integer', minimum: 0, description: 'The version that the page was opened with; 0 while nothing is saved' })
  @IsInt(VERSION)
  @Min(0, VERSION)
  version!: number;
}

class TotalsEmployeeDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: 'Asha Rao' })
  name!: string;

  @ApiProperty({ example: 'EMP-00012' })
  employeeCode!: string;
}

class TotalsAmountsDto implements Record<TotalsField, string | null> {
  @ApiProperty({ example: '162000.00' })
  pay!: string;

  @ApiProperty({ example: '150000.00' })
  payWithoutBonus!: string;

  @ApiProperty({ example: '0.00' })
  incomeTax!: string;

  @ApiProperty({ type: String, nullable: true })
  ptFirstHalf!: string | null;

  @ApiProperty({ type: String, nullable: true })
  ptSecondHalf!: string | null;

  @ApiProperty({ type: String, nullable: true })
  lastYearPay!: string | null;
}

export class PersonTotalsDto {
  @ApiProperty({ type: TotalsEmployeeDto })
  employee!: TotalsEmployeeDto;

  @ApiProperty({ description: 'False without the right to change pay, and for the own record: the Owner enters that one' })
  mayChange!: boolean;

  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ type: TotalsAmountsDto, nullable: true, description: 'Null: none for this first month' })
  totals!: TotalsAmountsDto | null;
}

class TotalsColumnDto {
  @ApiProperty({ enum: TOTALS_FIELDS })
  field!: TotalsField;

  @ApiProperty({ example: 'Salary from April to December 2026' })
  name!: string;

  @ApiProperty({ description: 'What to type' })
  about!: string;
}

export class OpeningTotalsDto {
  @ApiProperty({ example: '2027-01' })
  firstMonth!: string;

  @ApiProperty({ format: 'date', description: 'The last day that the totals are about', example: '2026-12-31' })
  until!: string;

  @ApiProperty({ type: [TotalsColumnDto], description: 'The numbers that this first month asks for, by the names they have in the file' })
  columns!: TotalsColumnDto[];

  @ApiProperty({ type: 'integer', description: 'How many people have none' })
  missing!: number;

  @ApiProperty({ description: 'Whether everybody without totals would be named: for the Owner, and for HR while no pay is hidden. It does not say whether somebody is' })
  tellsAll!: boolean;

  @ApiProperty({ type: [PersonTotalsDto], description: 'By name: who works here in the first month and did before, without people whose pay only the Owner sees' })
  people!: PersonTotalsDto[];
}

export class OpeningTotalsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: OpeningTotalsDto })
  data!: OpeningTotalsDto;
}

export class PersonTotalsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: PersonTotalsDto })
  data!: PersonTotalsDto;
}

export class CheckedTotalsDto {
  @ApiProperty({ description: 'Goes back with the save' })
  checked!: string;

  @ApiProperty({ type: 'integer', example: 50 })
  people!: number;

  @ApiProperty({ type: 'integer', description: 'How many of them have other totals now, or none', example: 12 })
  changed!: number;

  @ApiProperty({ type: 'integer', example: 3 })
  errors!: number;

  @ApiProperty({ type: 'integer', example: 2 })
  warnings!: number;

  @ApiProperty({ type: [ImportRowDto], description: 'Every row with somebody in it, in the order of the file' })
  rows!: ImportRowDto[];
}

export class CheckedTotalsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: CheckedTotalsDto })
  data!: CheckedTotalsDto;
}

export class SavedTotalsDto {
  @ApiProperty({ type: 'integer', example: 50 })
  people!: number;

  @ApiProperty({ type: 'integer', example: 12 })
  changed!: number;
}

export class SavedTotalsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: SavedTotalsDto })
  data!: SavedTotalsDto;
}
