import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ReturnCondition } from '@prisma/client';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsDateString, IsEnum, IsInt, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';

export class CreateCustomerReturnItemDto {
  @ApiProperty()
  @IsUUID()
  productId!: string;

  @ApiProperty()
  @Type(() => Number)
  @Min(0.0001)
  quantity!: number;

  @ApiPropertyOptional({ default: 'UNIT' })
  @IsOptional()
  @IsString()
  uom?: string;

  /** May be left out when the return names its invoice: the price the line was billed at is used. */
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @Min(0)
  unitPrice?: number;

  /**
   * The invoice line it comes back from (GET returns/customer/returnable). When the product is on several and none is
   * named, a price is needed (and a service still needs the line): lines at different prices share the quantity.
   */
  @ApiPropertyOptional()
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  billLineNo?: number;

  @ApiPropertyOptional({ enum: ReturnCondition, default: ReturnCondition.SELLABLE, description: 'DAMAGED goods are written off to the damaged register instead of restocked' })
  @IsOptional()
  @IsEnum(ReturnCondition)
  condition?: ReturnCondition;

  /** B3.7c: a serialised product's serials, one per unit (serials module). */
  @ApiPropertyOptional({ type: [String] })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  serialNumbers?: string[];
}

export class CreateCustomerReturnDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  returnDate?: string;

  @ApiProperty()
  @IsUUID()
  customerId!: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invoiceId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  salesOrderId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  reason?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiProperty({ type: [CreateCustomerReturnItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateCustomerReturnItemDto)
  items!: CreateCustomerReturnItemDto[];
}
