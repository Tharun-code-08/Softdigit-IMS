import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * A component's code and type are its identity — payslip lines copy them, so they cannot
 * change; the name, the statutory flag and the active switch may.
 */
export class UpdateSalaryComponentDto {
  @ApiPropertyOptional({ maxLength: 100 })
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(100)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isStatutory?: boolean;

  @ApiPropertyOptional({ description: 'False archives the component; its code and history stay' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}
