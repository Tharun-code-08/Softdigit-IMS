import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, ValidateNested } from 'class-validator';

const FINGERPRINT = /^[0-9a-f]{64}$/;
/** Far more than a check of the largest company has. */
const MOST_POINTS = 5_000;

class ConfirmedPointDto {
  @ApiProperty({ example: 'NET_CHANGED' })
  @IsString()
  @MaxLength(40)
  code!: string;

  @ApiProperty({ type: String, format: 'uuid', nullable: true })
  @IsOptional()
  @IsUUID()
  employeeId!: string | null;

  @ApiProperty({ description: 'As in the check that was shown. It alone decides which point is confirmed' })
  @Matches(FINGERPRINT, { message: 'Load the check again.' })
  hash!: string;
}

export class ReviewRunDto {
  @ApiPropertyOptional({ type: [String], format: 'uuid', description: 'The employees the user was shown as not calculated and agreed to leave out. Not for a run of the new payroll' })
  @IsOptional()
  @IsArray()
  @IsUUID(undefined, { each: true })
  confirmedEmployeeIds?: string[];

  @ApiPropertyOptional({ type: [ConfirmedPointDto], maxItems: MOST_POINTS, description: 'For a run of the new payroll: each point under "look at" of its check, once somebody has looked at it' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(MOST_POINTS)
  @ValidateNested({ each: true })
  @Type(() => ConfirmedPointDto)
  confirmed?: ConfirmedPointDto[];

  @ApiPropertyOptional({ type: String, nullable: true, description: 'With the points: the calculation that the check was about. Other payslips are refused' })
  @IsOptional()
  @Matches(FINGERPRINT, { message: 'Load the check again.' })
  calculation?: string | null;
}
