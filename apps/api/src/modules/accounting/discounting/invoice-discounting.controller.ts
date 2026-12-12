import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { CancelInvoiceDiscountingDto, OpenInvoicesQueryDto, SaveInvoiceDiscountingDto, SettleInvoiceDiscountingDto } from './dto/invoice-discounting.dto';
import { InvoiceDiscountingService } from './invoice-discounting.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

/** Invoice discounting (accounting roadmap 7.4): reading needs accounting:read; everything else, accounting:bank. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/invoice-discountings')
export class InvoiceDiscountingController {
  constructor(private readonly discounting: InvoiceDiscountingService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Invoice discountings, with where their invoices stand against the advance' })
  list(@CurrentUser() user: RequestUser) {
    return this.discounting.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:bank')
  @Get('open-invoices')
  @ApiOperation({ summary: "A shop's invoices that can be pledged: open, in the base currency, not pledged elsewhere" })
  openInvoices(@CurrentUser() user: RequestUser, @Query() query: OpenInvoicesQueryDto) {
    return this.discounting.openInvoices(user, requireCompanyId(user), query.shopId);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'One invoice discounting with its invoices' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.discounting.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:bank')
  @Post()
  @ApiOperation({ summary: 'Puts invoices and the financier’s terms in a draft discounting (nothing is posted)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: SaveInvoiceDiscountingDto) {
    return this.discounting.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:bank')
  @Patch(':id')
  @ApiOperation({ summary: 'Changes a draft (the whole of it is sent)' })
  update(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveInvoiceDiscountingDto) {
    return this.discounting.update(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:bank')
  @Delete(':id')
  @ApiOperation({ summary: 'Deletes a draft' })
  remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.discounting.remove(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/disburse')
  @ApiOperation({ summary: 'The advance received: posts the net into the bank, the charges and the loan' })
  disburse(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    return this.discounting.disburse(user, requireCompanyId(user), id);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/settle')
  @ApiOperation({ summary: 'The advance repaid: posts the loan cleared, any further interest, out of the bank' })
  settle(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: SettleInvoiceDiscountingDto) {
    return this.discounting.settle(user, requireCompanyId(user), id, dto);
  }

  @RequirePermission('accounting:bank')
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancels a draft, or a disbursed one by reversing its disbursement' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: CancelInvoiceDiscountingDto) {
    return this.discounting.cancel(user, requireCompanyId(user), id, dto.reason);
  }
}
