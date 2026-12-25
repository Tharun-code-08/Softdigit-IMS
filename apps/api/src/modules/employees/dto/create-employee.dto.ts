import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsEmail,
  IsEnum,
  IsNumber,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  Min,
} from 'class-validator';
import { EmployeeStatus, EmploymentType, HrFatherOrHusband, PayType } from '@prisma/client';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

export class CreateEmployeeDto {
  @ApiPropertyOptional({ description: 'Auto-generated as EMP-00001 style when left out' })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  employeeCode?: string;

  @ApiProperty()
  @IsString()
  @MaxLength(150)
  name!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsEmail()
  email?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(20)
  phone?: string;

  @ApiPropertyOptional({ description: 'Date of birth, ISO date (YYYY-MM-DD)' })
  @IsOptional()
  @IsCalendarDay({ minYear: 1900 })
  dateOfBirth?: string | null;

  @ApiPropertyOptional({ example: 'Male', maxLength: 20, description: 'Female, Male or Other; an older text stays until it is changed' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  gender?: string;

  @ApiPropertyOptional({ maxLength: 150, description: 'For registers and payslips, together with fatherOrHusband' })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  fatherOrHusbandName?: string | null;

  @ApiPropertyOptional({ enum: HrFatherOrHusband, description: 'Whose name fatherOrHusbandName is' })
  @IsOptional()
  @IsEnum(HrFatherOrHusband)
  fatherOrHusband?: HrFatherOrHusband | null;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  address?: string;

  @ApiPropertyOptional({ description: 'Name and phone to call in an emergency', maxLength: 200 })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  emergencyContact?: string;

  @ApiPropertyOptional({ description: 'PAN, such as ABCDE1234F', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  panNumber?: string | null;

  @ApiPropertyOptional({ description: 'PF number (UAN), 12 digits', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  uanNumber?: string | null;

  @ApiPropertyOptional({ description: 'ESI number, 10 digits', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  esiNumber?: string | null;

  @ApiPropertyOptional({ description: 'Only the last four digits of the Aadhaar number', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  aadhaarLast4?: string | null;

  @ApiPropertyOptional({ description: 'Another identity document, e.g. Voter ID, driving licence, passport', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  idProofType?: string;

  @ApiPropertyOptional({ maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  idProofNumber?: string;

  @ApiPropertyOptional({ description: "The company's department" })
  @IsOptional()
  @IsUUID()
  departmentId?: string | null;

  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  designation?: string;

  @ApiPropertyOptional({ enum: EmploymentType, default: EmploymentType.FULL_TIME })
  @IsOptional()
  @IsEnum(EmploymentType)
  employmentType?: EmploymentType;

  @ApiPropertyOptional({ description: 'First day of work, ISO date (YYYY-MM-DD)' })
  @IsOptional()
  @IsCalendarDay({ minYear: 1900 })
  joiningDate?: string | null;

  @ApiPropertyOptional({ description: 'Last day of work, ISO date (YYYY-MM-DD)' })
  @IsOptional()
  @IsCalendarDay({ minYear: 1900 })
  exitDate?: string | null;

  @ApiPropertyOptional({ enum: EmployeeStatus, default: EmployeeStatus.ACTIVE })
  @IsOptional()
  @IsEnum(EmployeeStatus)
  status?: EmployeeStatus;

  @ApiPropertyOptional({ description: 'The manager this employee reports to' })
  @IsOptional()
  @IsUUID()
  reportsToId?: string | null;

  @ApiPropertyOptional({ description: 'The location the employee works at' })
  @IsOptional()
  @IsUUID()
  shopId?: string | null;

  @ApiPropertyOptional({ description: 'A login of this company to link the employee to; optional' })
  @IsOptional()
  @IsUUID()
  userId?: string | null;

  @ApiPropertyOptional({ enum: PayType, default: PayType.MONTHLY })
  @IsOptional()
  @IsEnum(PayType)
  payType?: PayType;

  @ApiPropertyOptional({ description: 'Basic pay per month (or hour, with the hourly pay type)' })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  basicSalary?: number | null;

  @ApiPropertyOptional({ description: 'Account holder name as the bank has it', maxLength: 150 })
  @IsOptional()
  @IsString()
  @MaxLength(150)
  bankAccountName?: string;

  @ApiPropertyOptional({ description: 'The account number the salary is credited to', maxLength: 30 })
  @IsOptional()
  @IsString()
  @MaxLength(30)
  bankAccountNumber?: string;

  @ApiPropertyOptional({ description: 'Bank IFSC code, e.g. HDFC0000123', maxLength: 11 })
  @IsOptional()
  @IsString()
  @MaxLength(11)
  bankIfsc?: string;

  @ApiPropertyOptional({ description: 'UPI id, e.g. name@bank', maxLength: 50 })
  @IsOptional()
  @IsString()
  @MaxLength(50)
  upiId?: string;

  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
