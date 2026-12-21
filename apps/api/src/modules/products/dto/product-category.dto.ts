import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength, ValidateIf, ValidateNested } from 'class-validator';

export class CreateProductCategoryDto {
  @ApiProperty({ example: 'Grocery' })
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name!: string;

  @ApiPropertyOptional({ example: 'GROC', description: 'Worked out from the name when left out.' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9-]{1,12}$/, { message: 'code is 1 to 12 letters, digits or dashes' })
  code?: string;

  @ApiPropertyOptional({ example: 'GRC', description: 'Worked out from the name when left out.' })
  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9]{1,8}$/, { message: 'skuPrefix is 1 to 8 letters or digits' })
  skuPrefix?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  description?: string;

  @ApiPropertyOptional({ example: '10063010', description: 'Default HSN for products in this category: 4, 6 or 8 digits.' })
  @IsOptional()
  @IsString()
  @Matches(/^(\d{4}|\d{6}|\d{8})?$/, { message: 'defaultHsnCode is 4, 6 or 8 digits' })
  defaultHsnCode?: string;

  @ApiPropertyOptional({ description: 'The accounting stock account this category posts to (a Stock account of the chart); null or left out: Stock In Hand takes it.' })
  @IsOptional()
  @ValidateIf((_dto, value) => value !== null)
  @IsUUID()
  stockAccountId?: string | null;
}

export class UpdateProductCategoryDto extends PartialType(CreateProductCategoryDto) {}

export class ImportProductCategoriesDto {
  @ApiProperty({ type: [CreateProductCategoryDto], description: 'Categories to add; names already in the list are skipped.' })
  @IsArray()
  @ArrayMaxSize(500)
  @ValidateNested({ each: true })
  @Type(() => CreateProductCategoryDto)
  categories!: CreateProductCategoryDto[];
}
