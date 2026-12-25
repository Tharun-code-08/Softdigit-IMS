import { ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsBoolean, IsOptional, IsString, MaxLength } from 'class-validator';
import { IsCalendarDay } from '../../../common/dto/is-calendar-day.decorator';
import { PartKindDto } from './part-kind.dto';

const emptyToUndefined = ({ value }: { value: unknown }) =>
  typeof value === 'string' && value.trim() === '' ? undefined : value;

/**
 * A component's code and type are its identity — payslip lines copy them, so they cannot
 * change; the name, the kind, the statutory flag and the active switch may.
 */
export class UpdateSalaryComponentDto extends PartKindDto {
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

  @ApiPropertyOptional({ description: 'With isActive false: the last day the component is paid (YYYY-MM-DD). Needed while staff still have it' })
  @IsOptional()
  @IsCalendarDay({ minYear: 2000 })
  lastDay?: string;

  @ApiPropertyOptional({ description: 'True once the user has agreed that pay lines starting after the last day are never paid', default: false })
  @IsOptional()
  @IsBoolean()
  confirmLaterLines?: boolean;
}
