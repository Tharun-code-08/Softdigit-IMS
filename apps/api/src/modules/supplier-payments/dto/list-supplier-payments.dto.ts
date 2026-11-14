import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsUUID } from 'class-validator';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';

export class ListSupplierPaymentsDto extends CursorPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplier_bill_id?: string;

  @ApiPropertyOptional({ description: 'Include reversed payments (hidden by default)', enum: ['true', 'false'] })
  @IsOptional()
  @IsIn(['true', 'false'])
  include_reversed?: 'true' | 'false';
}
