import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsIn, IsInt, IsOptional, IsString, IsUUID, Max, MaxLength, Min, ValidateIf } from 'class-validator';

const hasMonth = ({ type }: { type?: unknown }) => type !== 'LEAVER';

export class CreatePayrollRunDto {
  @ApiPropertyOptional({ enum: ['LEAVER', 'EXTRA'], description: 'A run beside the monthly one, of the new payroll. LEAVER: the last pay of one person, without a month. EXTRA: for some people and a month. Without it: the monthly run' })
  @IsOptional()
  @IsIn(['LEAVER', 'EXTRA'])
  type?: 'LEAVER' | 'EXTRA';

  @ApiPropertyOptional({ description: 'The year paid for, e.g. 2027. This and the month not with LEAVER' })
  @ValidateIf(hasMonth)
  @IsInt()
  @Min(2000)
  @Max(2100)
  periodYear?: number;

  @ApiPropertyOptional({ description: 'The month paid for, 1-12' })
  @ValidateIf(hasMonth)
  @IsInt()
  @Min(1)
  @Max(12)
  periodMonth?: number;

  @ApiPropertyOptional({ type: [String], format: 'uuid', maxItems: 200, description: 'With LEAVER exactly one person, with EXTRA 1 to 200' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID(undefined, { each: true })
  employeeIds?: string[];

  @ApiPropertyOptional({ format: 'uuid', description: 'With LEAVER and EXTRA: made once by the page. The same request again answers the first run' })
  @IsOptional()
  @IsUUID()
  key?: string;

  @ApiPropertyOptional({ enum: [true], description: "The Owner's own run, for the people whose pay is hidden. For the Owner alone, and only of the new payroll. With LEAVER the server says it" })
  // As it was sent: any other word would become true.
  @Transform(({ obj }: { obj: { ownerOnly?: unknown } }) => obj.ownerOnly)
  @IsOptional()
  @Equals(true)
  ownerOnly?: true;

  @ApiPropertyOptional({ maxLength: 500 })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  notes?: string;
}
