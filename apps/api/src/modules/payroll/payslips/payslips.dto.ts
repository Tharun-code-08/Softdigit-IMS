import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min } from 'class-validator';
import { Type } from 'class-transformer';
import { HrSetupAnswer } from '../../hr-setup/hr-setup.dto';
import type { FileState, MyStatus } from './release-state';

const PEOPLE = { message: 'Choose people from the list.' };

export class ReleasePayslipsDto {
  @ApiPropertyOptional({ type: [String], format: 'uuid', description: 'Without it: everybody in the run whose payslip is not released' })
  @IsOptional()
  @IsArray(PEOPLE)
  @ArrayMinSize(1, PEOPLE)
  @ArrayMaxSize(5000, PEOPLE)
  @IsUUID(undefined, { ...PEOPLE, each: true })
  employeeIds?: string[];
}

export class PayslipPdfQuery {
  @ApiPropertyOptional({ type: 'integer', description: 'An earlier version. Without it: the one that counts now' })
  @IsOptional()
  @Type(() => Number)
  @IsInt({ message: 'Choose a version from the list.' })
  @Min(1, { message: 'Choose a version from the list.' })
  @Max(1000, { message: 'Choose a version from the list.' })
  version?: number;

  @ApiPropertyOptional({ enum: ['true', 'false'], description: 'With a line for the employer to sign and one for the employee' })
  @IsOptional()
  @IsIn(['true', 'false'], { message: 'Choose true or false.' })
  signatures?: 'true' | 'false';
}

export class EmailPayslipDto {
  @ApiProperty({ description: 'The address that the page showed: that of the record. Another one now is refused', example: 'asha@example.com' })
  @IsString({ message: 'Confirm the address first.' })
  @MaxLength(320, { message: 'Confirm the address first.' })
  to!: string;
}

export class ReleasedDto {
  @ApiProperty({ type: 'integer', description: 'How many payslips were released now. Those that were released before stay as they are' })
  released!: number;
}

export class ReleasedAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: ReleasedDto })
  data!: ReleasedDto;
}

export class PayslipVersionDto {
  @ApiProperty({ type: 'integer' })
  version!: number;

  @ApiProperty({ format: 'uuid', description: 'For its PDF' })
  payslipId!: string;

  @ApiProperty({ format: 'date-time' })
  releasedAt!: string;

  @ApiProperty({ example: 'Meena Iyer' })
  releasedBy!: string;

  @ApiProperty({ type: String, format: 'date-time', nullable: true, description: 'When the person opened it first in the app' })
  openedAt!: string | null;

  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  takenBackAt!: string | null;

  @ApiProperty({ enum: ['READY', 'MAKING', 'LATE', 'STORAGE_FULL', 'NO_SUBSCRIPTION'], description: 'The PDF. LATE: it was tried several times, and is tried again. The last two say what the company has to put right first' })
  file!: FileState;
}

export class EmployeePayslipDto {
  @ApiProperty({ example: '2027-01' })
  month!: string;

  @ApiProperty({ format: 'uuid' })
  runId!: string;

  @ApiProperty({ enum: ['MONTHLY', 'LEAVER', 'EXTRA'] })
  type!: 'MONTHLY' | 'LEAVER' | 'EXTRA';

  @ApiProperty({ type: [PayslipVersionDto], description: 'The newest first' })
  versions!: PayslipVersionDto[];
}

export class EmployeePayslipsDto {
  @ApiProperty({ type: String, nullable: true, description: 'Where an email goes' })
  email!: string | null;

  @ApiProperty({ type: [EmployeePayslipDto], description: 'The newest month first' })
  payslips!: EmployeePayslipDto[];
}

export class EmployeePayslipsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: EmployeePayslipsDto })
  data!: EmployeePayslipsDto;
}

export class MyPayslipDto {
  @ApiProperty({ format: 'uuid' })
  id!: string;

  @ApiProperty({ example: '2026-11' })
  month!: string;

  @ApiProperty({ enum: ['NEW', 'READY', 'BEING_CORRECTED'] })
  status!: MyStatus;

  @ApiProperty({ type: String, nullable: true, description: 'Null for the pay of the month, else "Extra pay" or "Final pay"' })
  title!: string | null;
}

export class MyPayslipsAnswerDto extends HrSetupAnswer {
  @ApiProperty({ type: [MyPayslipDto] })
  data!: MyPayslipDto[];
}
