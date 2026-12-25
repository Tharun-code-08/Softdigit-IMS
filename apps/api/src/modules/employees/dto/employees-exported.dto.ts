import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { EmployeeStatus } from '@prisma/client';
import { Type } from 'class-transformer';
import { IsBoolean, IsEnum, IsIn, IsInt, IsOptional, IsUUID, Max, Min, ValidateNested } from 'class-validator';

/** Which people the file holds. Of a search only that there was one: what was typed can be a name or a number. */
class ExportFilters {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  departmentId?: string;

  @ApiPropertyOptional({ enum: EmployeeStatus })
  @IsOptional()
  @IsEnum(EmployeeStatus)
  status?: EmployeeStatus;

  @ApiPropertyOptional({ enum: ['all', 'active', 'inactive'] })
  @IsOptional()
  @IsIn(['all', 'active', 'inactive'])
  state?: 'all' | 'active' | 'inactive';

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  searched?: boolean;
}

export class EmployeesExportedDto {
  @ApiProperty({ description: 'How many people the file holds' })
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  people!: number;

  @ApiProperty({ type: ExportFilters })
  @ValidateNested()
  @Type(() => ExportFilters)
  filters!: ExportFilters;
}
