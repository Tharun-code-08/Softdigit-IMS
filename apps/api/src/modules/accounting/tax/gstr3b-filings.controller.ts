import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsDateString, IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, Matches, MaxLength, MinLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';
import { Gstr3bFilingsService } from './gstr3b-filings.service';

export class MarkGstr3bFiledDto {
  @ApiProperty({ example: '2026-08', description: 'The return month' })
  @Matches(/^\d{4}-\d{2}$/, { message: 'month must be YYYY-MM' })
  month!: string;

  @ApiPropertyOptional({ description: 'The GSTIN filed for, when the company has more than one' })
  @IsOptional()
  @IsUUID()
  registrationId?: string;

  @ApiPropertyOptional({ enum: ['auto', 'books'], description: 'Where the filed input tax credit came from, as on the GSTR-3B page' })
  @IsOptional()
  @IsIn(['auto', 'books'])
  itc?: 'auto' | 'books';

  @ApiProperty({ example: '2026-09-20', description: 'The day it was filed on the GST portal' })
  @IsDateString()
  filedOn!: string;

  @ApiPropertyOptional({ example: 'AA2909260123456', description: 'The acknowledgement reference number (ARN) the portal gave' })
  @IsOptional()
  @IsString()
  @Matches(/^\s*[A-Za-z0-9]{10,20}\s*$/, { message: 'The ARN is 10 to 20 letters and digits' })
  arn?: string;
}

export class UndoGstr3bFilingDto {
  @ApiProperty({ example: 'Marked the wrong month' })
  @IsString()
  @IsNotEmpty()
  @MinLength(5, { message: 'Say why in a few words' })
  @MaxLength(500)
  reason!: string;
}

export class Gstr3bLedgerQueryDto {
  @ApiPropertyOptional({ description: 'One GSTIN; all of them when left out' })
  @IsOptional()
  @IsString()
  @MaxLength(15)
  gstin?: string;
}

/**
 * GSTR-3B months marked as filed and the 4(D)(1) reclaim ledger (accounting roadmap 2, slice 9.7): reading needs
 * compliance:report; marking a month as filed and undoing it need compliance:write.
 */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('compliance')
// As GSTR-2B reconciliation, which the reclaims come from: Pro and Plus. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting/gst-reports/gstr3b/filings')
export class Gstr3bFilingsController {
  constructor(private readonly filings: Gstr3bFilingsService) {}

  @RequirePermission('compliance:report')
  @Get()
  @ApiOperation({ summary: 'GSTR-3B months marked as filed, by GSTIN, with credit reversed under 4(B)(2), taken back under 4(D)(1), and the balance' })
  ledger(@CurrentUser() user: RequestUser, @Query() query: Gstr3bLedgerQueryDto) {
    return this.filings.ledger(requireCompanyId(user), query.gstin);
  }

  @RequirePermission('compliance:write')
  @Post()
  @ApiOperation({ summary: "Mark a GSTIN's GSTR-3B for a month as filed: records table 4 and what it reversed and took back" })
  markFiled(@CurrentUser() user: RequestUser, @Body() dto: MarkGstr3bFiledDto) {
    return this.filings.markFiled(user, requireCompanyId(user), dto);
  }

  @RequirePermission('compliance:write')
  @Post(':id/undo')
  @ApiOperation({ summary: "Undo the GSTIN's latest month marked as filed, with a reason" })
  undo(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UndoGstr3bFilingDto) {
    return this.filings.undo(user, requireCompanyId(user), id, dto.reason);
  }
}
