import { Body, Controller, Get, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { LedgerRepostService, REPOST_TYPES, type RepostType } from './ledger-repost.service';

export class RepostDocumentQueryDto {
  @ApiProperty({ enum: REPOST_TYPES }) @IsIn([...REPOST_TYPES]) documentType!: RepostType;
  @ApiPropertyOptional({ description: 'The document (or give its number)' }) @IsOptional() @IsUUID() documentId?: string;
  @ApiPropertyOptional({ example: 'INV-00042', description: 'Its number (or give the document)' }) @IsOptional() @IsString() @MaxLength(60) number?: string;
}

export class RepostDocumentDto extends RepostDocumentQueryDto {
  @ApiProperty({ example: 'UPI now settles into the HDFC account' }) @IsString() @IsNotEmpty() @MaxLength(500) reason!: string;
}

/** Reposting (accounting roadmap 8.2b): the history and the preview need accounting:read; reposting, accounting:close. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/reposts')
export class LedgerRepostController {
  constructor(private readonly reposts: LedgerRepostService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Reposts made, newest first' })
  history(@CurrentUser() user: RequestUser) {
    return this.reposts.history(requireCompanyId(user));
  }

  @RequirePermission('accounting:read')
  @Get('preview')
  @ApiOperation({ summary: "A document's voucher now and as it would post today, and whether it can be reposted (posts nothing)" })
  preview(@CurrentUser() user: RequestUser, @Query() query: RepostDocumentQueryDto) {
    return this.reposts.preview(requireCompanyId(user), query);
  }

  @RequirePermission('accounting:close')
  @Post()
  @ApiOperation({ summary: "Reverses the document's voucher and posts it afresh on its date, or posts a missing one" })
  repost(@CurrentUser() user: RequestUser, @Body() dto: RepostDocumentDto) {
    return this.reposts.repost(user, requireCompanyId(user), dto);
  }
}
