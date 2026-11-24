import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsOptional, IsString, IsUUID, Length, Matches, ValidateNested } from 'class-validator';

export class AttributeValueDto {
  @ApiProperty({ example: 'Red' }) @IsString() @Length(1, 40) value!: string;
  @ApiPropertyOptional({ example: 'RED', description: 'Goes into variant SKUs; defaults from the value' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{1,12}$/, { message: 'code must be letters and digits (up to 12)' })
  code?: string;
}

/** B3.2: an attribute products vary by, with its values. */
export class CreateAttributeDto {
  @ApiProperty({ example: 'Colour' }) @IsString() @Length(1, 40) name!: string;
  @ApiProperty({ type: [AttributeValueDto] })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AttributeValueDto)
  values!: AttributeValueDto[];
}

export class AddValuesDto {
  @ApiProperty({ type: [AttributeValueDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AttributeValueDto)
  values!: AttributeValueDto[];
}

export class VariantAttributeDto {
  @ApiProperty() @IsUUID() attributeId!: string;
  @ApiProperty({ type: [String] }) @IsArray() @ArrayMinSize(1) @ArrayMaxSize(50) @IsUUID('all', { each: true }) valueIds!: string[];
}

/** B3.2: the variants to make from a template: every combination of these values. */
export class GenerateVariantsDto {
  @ApiProperty({ type: [VariantAttributeDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => VariantAttributeDto)
  attributes!: VariantAttributeDto[];
}
