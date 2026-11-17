import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { IsString, IsUUID, Matches } from 'class-validator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import type { RequestUser } from '../../../common/types/request-user';
import { VoucherLookupService } from './voucher-lookup.service';

export class VoucherLookupQueryDto {
  /** gl_vouchers.source_type: INVOICE, PAYMENT_RECEIPT, SUPPLIER_BILL, JOURNAL_ENTRY, ... */
  @IsString()
  @Matches(/^[A-Za-z_]{2,40}$/)
  sourceType!: string;

  @IsUUID()
  sourceId!: string;
}

@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
@Controller('accounting/vouchers')
export class VouchersController {
  constructor(private readonly vouchers: VoucherLookupService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: "A document's vouchers: the one that stands, with its lines, and every voucher it posted" })
  forDocument(@CurrentUser() user: RequestUser, @Query() query: VoucherLookupQueryDto) {
    return this.vouchers.forDocument(requireCompanyId(user), query.sourceType, query.sourceId);
  }
}
