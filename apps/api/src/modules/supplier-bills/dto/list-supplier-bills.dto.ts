import { ApiPropertyOptional, IntersectionType } from '@nestjs/swagger';
import { SupplierBillStatus } from '@prisma/client';
import { IsBoolean, IsEnum, IsOptional, IsUUID, IsString, MaxLength } from 'class-validator';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';
import { DateRangeQueryDto } from '../../../common/dto/date-range.dto';
import { QueryFlag } from '../../../common/dto/query-flag.decorator';

export class ListSupplierBillsDto extends IntersectionType(CursorPageDto, DateRangeQueryDto) {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ enum: SupplierBillStatus })
  @IsOptional()
  @IsEnum(SupplierBillStatus)
  status?: SupplierBillStatus;

  @ApiPropertyOptional({ description: 'Only bills with something left to pay: issued, or paid in part' })
  @IsOptional()
  @QueryFlag()
  @IsBoolean()
  unpaid?: boolean;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplier_id?: string;

  /** Apps plan S14: bills raised against one purchase order. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  purchase_order_id?: string;

  /** Apps plan S14: bills raised on one goods receipt. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  goods_receipt_id?: string;

  @ApiPropertyOptional({ description: 'Number or party name contains (case-insensitive)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}
