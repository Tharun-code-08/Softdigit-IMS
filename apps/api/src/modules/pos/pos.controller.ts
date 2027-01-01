import { Body, Controller, Get, Headers, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { RequiresPlanFeature } from '../billing/decorators/requires-plan-feature.decorator';
import { CompletePosSaleDto, PreviewPosSaleDto } from './dto/complete-pos-sale.dto';
import { ListPosSalesDto } from './dto/pos-sales.dto';
import { PosSalesService } from './pos-sales.service';
import { PosService } from './pos.service';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';

@ApiTags('pos')
@ApiBearerAuth()
@RequiresModule('invoices')
// The point of sale starts at Pro; reads stay open so a company that downgrades still sees its sales.
@RequiresPlanFeature('pos')
@Controller('pos')
export class PosController {
  constructor(
    private readonly pos: PosService,
    private readonly sales: PosSalesService,
  ) {}

  /** Past bills: not for somebody who holds pos:sell alone. */
  @Get('sales')
  @RequirePermission('shop:write')
  @ApiOperation({ summary: "A shop's till bills of one day, newest first" })
  listSales(@CurrentUser() user: RequestUser, @Query() query: ListPosSalesDto) {
    return this.sales.list(user, query);
  }

  @Post('sales/preview')
  @RequireAnyPermission('shop:write', 'pos:sell')
  @ApiOperation({ summary: 'Work out a sale without saving it: lines at the till’s prices with GST, the total to collect, stock shortfalls' })
  previewSale(@CurrentUser() user: RequestUser, @Body() dto: PreviewPosSaleDto) {
    return this.pos.previewSale(user, dto);
  }

  @Post('sales')
  @RequireAnyPermission('shop:write', 'pos:sell')
  @TrialDocumentCap('invoices')
  @ApiOperation({ summary: 'Complete a POS sale with invoice, stock and payment records atomically' })
  completeSale(@CurrentUser() user: RequestUser, @Body() dto: CompletePosSaleDto, @Headers('x-idempotency-key') headerKey?: string) {
    return this.pos.completeSale(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? headerKey });
  }
}
