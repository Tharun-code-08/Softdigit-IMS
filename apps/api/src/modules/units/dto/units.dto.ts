import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsNumber, IsOptional, IsString, IsUUID, Length, Matches, Max, ValidateNested } from 'class-validator';

/** B3.1: a unit of measure. */
export class CreateUomDto {
  @ApiProperty({ example: 'BOX', description: 'Upper case letters and digits, as documents print it' })
  @IsString()
  @Length(1, 20)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9 ._-]*$/, { message: 'code must be letters and digits' })
  code!: string;
  @ApiProperty({ example: 'Box' }) @IsString() @Length(1, 60) name!: string;
  @ApiPropertyOptional({ description: 'Quantities in this unit are whole numbers' }) @IsOptional() @IsBoolean() wholeNumber?: boolean;
}

export class UpdateUomDto {
  @ApiPropertyOptional() @IsOptional() @IsString() @Length(1, 60) name?: string;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() wholeNumber?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}

export class ProductUnitDto {
  @ApiProperty() @IsUUID() uomId!: string;
  @ApiProperty({ example: 12, description: 'Stock units in one of this unit' })
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 6 })
  @Max(1_000_000)
  factor!: number;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isPurchaseDefault?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isSalesDefault?: boolean;
}

/** The product's other units, replacing the ones it has. */
export class SaveProductUnitsDto {
  @ApiProperty({ type: [ProductUnitDto] })
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ProductUnitDto)
  units!: ProductUnitDto[];
}
