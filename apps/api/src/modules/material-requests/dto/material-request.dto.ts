import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEnum, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import { MaterialRequestPurpose, MaterialRequestStatus } from '@prisma/client';
import { CursorPageDto } from '../../../common/dto/cursor-page.dto';
import { LowStockSeenDto } from '../../../common/purchasing/ordered-meanwhile';

export class MaterialRequestLineDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  /** In the product's stock unit. */
  @ApiProperty({ minimum: 0.001 })
  @Type(() => Number)
  // Three outside the Guest house template (checked by the service).
  @IsNumber({ maxDecimalPlaces: 4 })
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(300)
  notes?: string;
}

export class CreateMaterialRequestDto {
  /** The shop that needs the goods; a shop-scoped person's own shop when left out. */
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ enum: MaterialRequestPurpose, default: MaterialRequestPurpose.PURCHASE })
  @IsOptional()
  @IsEnum(MaterialRequestPurpose)
  purpose?: MaterialRequestPurpose;

  @ApiPropertyOptional({ example: '2027-01-20' })
  @IsOptional()
  @IsDateString({ strict: true })
  requiredBy?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  notes?: string;

  @ApiProperty({ type: [MaterialRequestLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(200)
  @ValidateNested({ each: true })
  @Type(() => MaterialRequestLineDto)
  items!: MaterialRequestLineDto[];

  @ApiPropertyOptional({ type: [LowStockSeenDto], description: 'As on a purchase order: what the person was shown of products that are asked for because they are low. Only looked at when the request is made' })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => LowStockSeenDto)
  lowStockSeen?: LowStockSeenDto[];

  @ApiPropertyOptional({ description: 'Client-supplied idempotency key (or the X-Idempotency-Key header): a repeat with the same key returns the request it made' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  idempotencyKey?: string;
}

/** A draft or rejected request's lines and details, replaced as a whole. */
export class UpdateMaterialRequestDto extends CreateMaterialRequestDto {}

export class SubmitMaterialRequestDto {
  /** Who approves it: another member of the company. */
  @ApiProperty()
  @IsUUID()
  approverId!: string;
}

export class ListMaterialRequestsDto extends CursorPageDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;

  @ApiPropertyOptional({ enum: MaterialRequestStatus })
  @IsOptional()
  @IsEnum(MaterialRequestStatus)
  status?: MaterialRequestStatus;

  @ApiPropertyOptional({ description: 'Request number contains (case-insensitive)' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  search?: string;
}

export class ReorderCheckDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shop_id?: string;
}

/** B3.3c: who the purchase order is to. */
export class MakePurchaseOrderDto {
  @ApiProperty()
  @IsString()
  @MaxLength(200)
  supplier!: string;
}

/** B3.3c: the shop the goods move from. */
export class MakeTransferDto {
  @ApiProperty()
  @IsUUID()
  fromShopId!: string;
}
