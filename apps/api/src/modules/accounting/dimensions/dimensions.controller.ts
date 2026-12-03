import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsBoolean, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { DimensionsService } from './dimensions.service';

export class CreateDimensionDto {
  @ApiProperty({ example: 'Project' })
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name!: string;

  @ApiPropertyOptional({ description: 'Journal lines on income and expense accounts must name a value (new entries only)' })
  @IsOptional()
  @IsBoolean()
  requiredOnPnl?: boolean;
}

export class UpdateDimensionDto {
  @ApiPropertyOptional({ example: 'Project' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(60)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  requiredOnPnl?: boolean;

  @ApiPropertyOptional({ description: 'Inactive: kept on what is posted, off the pick lists' })
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

export class CreateDimensionValueDto {
  @ApiProperty({ example: 'P-101' })
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  code!: string;

  @ApiProperty({ example: 'Warehouse fit-out' })
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;
}

export class UpdateDimensionValueDto {
  @ApiPropertyOptional({ example: 'P-101' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(30)
  code?: string;

  @ApiPropertyOptional({ example: 'Warehouse fit-out' })
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsBoolean()
  isActive?: boolean;
}

/**
 * Accounting dimensions (accounting roadmap 2, slice 10.1a). As cost centers: reading needs accounting:read, setting
 * them up needs accounting:close, and every plan with accounting has them.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/dimensions')
export class DimensionsController {
  constructor(private readonly dimensions: DimensionsService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Accounting dimensions with their values' })
  list(@CurrentUser() user: RequestUser) {
    return this.dimensions.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:close')
  @Post()
  @ApiOperation({ summary: 'Add a dimension (at most five per company)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateDimensionDto) {
    return this.dimensions.createDimension(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:close')
  @Patch(':id')
  @ApiOperation({ summary: 'Rename a dimension, make it required, or make it inactive' })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateDimensionDto) {
    return this.dimensions.updateDimension(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a dimension none of whose values is used yet' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.dimensions.deleteDimension(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:close')
  @Post(':id/values')
  @ApiOperation({ summary: 'Add a value to a dimension' })
  createValue(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CreateDimensionValueDto) {
    return this.dimensions.createValue(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:close')
  @Patch('values/:valueId')
  @ApiOperation({ summary: 'Change a value, or make it inactive' })
  updateValue(@CurrentUser() user: RequestUser, @Param('valueId', new ParseUUIDPipe()) valueId: string, @Body() dto: UpdateDimensionValueDto) {
    return this.dimensions.updateValue(user, requireCompanyId(user), valueId, dto);
  }

  @RequirePermission('accounting:close')
  @Delete('values/:valueId')
  @ApiOperation({ summary: 'Delete a value not used yet' })
  removeValue(@CurrentUser() user: RequestUser, @Param('valueId', new ParseUUIDPipe()) valueId: string) {
    return this.dimensions.deleteValue(user, requireCompanyId(user), valueId);
  }
}
