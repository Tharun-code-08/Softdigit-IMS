import { ApiPropertyOptional } from '@nestjs/swagger';
import { GstSupplyType } from '@prisma/client';
import { Type } from 'class-transformer';
import {
  ArrayMinSize,
  IsArray,
  IsDateString,
  IsEnum,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { CreateSalesOrderItemDto } from './create-sales-order.dto';
import { CustomFieldsProperty } from '../../../common/config/custom-field-values';

export class UpdateSalesOrderDto {
  @CustomFieldsProperty()
  customFields?: Record<string, unknown>;

  @ApiPropertyOptional()
  @IsOptional()
  @IsDateString()
  orderDate?: string;

  @ApiPropertyOptional({ type: String, nullable: true, description: 'Kept from the order when omitted; null clears it' })
  @IsOptional()
  @IsDateString()
  expectedDate?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  customerId?: string;

  @ApiPropertyOptional({ description: "B2.2: the sales person credited (not a team); the customer's when left out" })
  @IsOptional()
  @IsUUID()
  salesPersonId?: string | null;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  remarks?: string;

  @ApiPropertyOptional({ enum: GstSupplyType, description: 'Kept from the order when omitted; with a place of supply, must agree with it' })
  @IsOptional()
  @IsEnum(GstSupplyType)
  gstSupplyType?: GstSupplyType;

  @ApiPropertyOptional({ example: '33', description: "Place of supply: the GST state code the goods go to (01 to 38, or 97). When omitted it is kept from the order, or worked out from the new customer when the customer changes" })
  @IsOptional()
  @IsString()
  @MaxLength(2)
  placeOfSupply?: string;

  @ApiPropertyOptional({ type: [CreateSalesOrderItemDto] })
  @IsOptional()
  @IsArray()
  @ArrayMinSize(1)
  @ValidateNested({ each: true })
  @Type(() => CreateSalesOrderItemDto)
  items?: CreateSalesOrderItemDto[];
}
