import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import { IsBoolean, IsNumber, IsOptional, IsString, IsUUID, Length, Max, Min } from 'class-validator';

/** B2.2: a node of the customer group, territory or sales person tree. */
export class CreateTreeNodeDto {
  @ApiProperty({ example: 'Wholesale' }) @IsString() @Length(1, 120) name!: string;
  @ApiPropertyOptional({ description: 'The folder it sits in; empty is the top' }) @IsOptional() @IsUUID() parentId?: string | null;
  @ApiPropertyOptional({ description: 'A folder for other nodes; customers are put in nodes that are not' }) @IsOptional() @IsBoolean() isGroup?: boolean;
  @ApiPropertyOptional() @IsOptional() @IsBoolean() isActive?: boolean;
}
export class UpdateTreeNodeDto extends PartialType(CreateTreeNodeDto) {}

export class CreateDefaultableNodeDto extends CreateTreeNodeDto {
  @ApiPropertyOptional({ description: 'New customers go here unless given another (one per company)' }) @IsOptional() @IsBoolean() isDefault?: boolean;
}
export class UpdateDefaultableNodeDto extends PartialType(CreateDefaultableNodeDto) {}

export class CreateSalesPersonDto extends CreateTreeNodeDto {
  @ApiPropertyOptional({ description: 'A member of the company who is this sales person' }) @IsOptional() @IsUUID() userId?: string | null;
  @ApiPropertyOptional({ description: 'Commission % of the invoice value before tax, earned as it is paid', example: 2.5 })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(100)
  commissionRate?: number;
}
export class UpdateSalesPersonDto extends PartialType(CreateSalesPersonDto) {}
