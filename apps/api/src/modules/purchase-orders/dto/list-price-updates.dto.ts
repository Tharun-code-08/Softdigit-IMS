import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsIn, IsInt, IsOptional, IsString, IsUUID, Matches, Max, MaxLength, Min } from 'class-validator';

const DAY = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;

export class ListPriceUpdatesDto {
  @ApiPropertyOptional({ description: 'First day, included', example: '2026-12-01' })
  @IsOptional()
  @Matches(DAY, { message: 'from must be a date like 2026-12-01' })
  from?: string;

  @ApiPropertyOptional({ description: 'Last day, included', example: '2026-12-31' })
  @IsOptional()
  @Matches(DAY, { message: 'to must be a date like 2026-12-31' })
  to?: string;

  @ApiPropertyOptional({ enum: ['up', 'down'], description: 'Only prices that went up, or down' })
  @IsOptional()
  @IsIn(['up', 'down'])
  direction?: 'up' | 'down';

  @ApiPropertyOptional({ enum: ['newest', 'change'], description: 'newest (the default), or change: the biggest rise in value first, the biggest fall last' })
  @IsOptional()
  @IsIn(['newest', 'change'])
  sort?: 'newest' | 'change';

  @ApiPropertyOptional({ description: 'Product name or code, supplier, or PO number' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;

  @ApiPropertyOptional({ description: 'Filter by shop (respects user scope)' })
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ example: 1 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  page?: number;

  @ApiPropertyOptional({ example: 50 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
