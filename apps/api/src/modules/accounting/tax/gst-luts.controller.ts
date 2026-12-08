import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { GstLutsService } from './gst-luts.service';

export class UpdateLutDto {
  @ApiPropertyOptional({ example: 'AD290426000123X', description: 'The ARN the GST portal gave the LUT' })
  @IsOptional()
  @IsString()
  @MaxLength(20)
  referenceNumber?: string;

  @ApiPropertyOptional({ example: '2026-04-01', description: 'Defaults to the start of the financial year' })
  @IsOptional()
  @IsDateString()
  validFrom?: string;

  @ApiPropertyOptional({ example: '2027-03-31', description: 'Defaults to the end of the financial year' })
  @IsOptional()
  @IsDateString()
  validTo?: string;
}

export class CreateLutDto extends UpdateLutDto {
  @ApiProperty({ example: '29AAACW1234K1Z9' }) @IsString() @IsNotEmpty() @MaxLength(15) gstin!: string;
  @ApiProperty({ example: '2026-27' }) @IsString() @IsNotEmpty() @MaxLength(7) financialYear!: string;
  @ApiProperty({ example: 'AD290426000123X' }) @IsString() @IsNotEmpty() @MaxLength(20) declare referenceNumber: string;
}

/**
 * Letters of undertaking (accounting roadmap 2, slice 9.3), one per GSTIN and financial year, under which exports and SEZ
 * supplies are made without paying IGST: reading needs compliance:read; changing them, compliance:write.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
@Controller('accounting/tax/luts')
export class GstLutsController {
  constructor(private readonly luts: GstLutsService) {}

  @RequirePermission('compliance:read')
  @Get()
  @ApiOperation({ summary: 'Letters of undertaking, newest financial year first, with how many invoices were made under each' })
  list(@CurrentUser() user: RequestUser) {
    return this.luts.list(requireCompanyId(user));
  }

  @RequirePermission('compliance:write')
  @Post()
  @ApiOperation({ summary: "Records a GSTIN's letter of undertaking for a financial year" })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateLutDto) {
    return this.luts.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Patch(':id')
  @ApiOperation({ summary: "Corrects a letter of undertaking's ARN or dates (never leaving out an invoice made under it)" })
  update(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateLutDto) {
    return this.luts.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('compliance:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Removes a letter of undertaking no invoice was made under' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.luts.remove(user, requireCompanyId(user), id);
  }
}
