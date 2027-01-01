import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateBillFromGoodsReceiptDto, CreateStandaloneSupplierBillDto } from './dto/create-supplier-bill.dto';
import { ListSupplierBillsDto } from './dto/list-supplier-bills.dto';
import { VoidSupplierBillDto } from './dto/void-supplier-bill.dto';
import { SupplierBillsService } from './supplier-bills.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';

@ApiTags('supplier-bills')
@ApiBearerAuth()
@RequiresModule('supplier-bills')
@Controller('supplier-bills')
export class SupplierBillsController {
  constructor(private readonly supplierBills: SupplierBillsService) {}

  @RequirePermission('shop:read')
  @Get()
  @ApiOperation({ summary: 'List supplier bills (paginated, shop-scoped, filterable)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListSupplierBillsDto) {
    return this.supplierBills.list(user, query);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Get('accounts')
  @ApiOperation({ summary: "The accounts a bill's lines can be charged to (expense and asset), and whether the books need one on every line" })
  lineAccounts(@CurrentUser() user: RequestUser) {
    return this.supplierBills.lineAccounts(user);
  }

  /** Before :id. The books' own list needs accounting:read, which a counter person lacks. */
  @RequireAnyPermission('shop:write', 'billing:write')
  @Get('payment-terms')
  @ApiOperation({ summary: 'The payment terms a supplier bill can name (empty until the books are set up)' })
  paymentTerms(@CurrentUser() user: RequestUser) {
    return this.supplierBills.paymentTerms(user);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post('preview')
  @ApiOperation({ summary: 'Work out a bill without a goods receipt without saving it: its lines with GST, totals, TDS and what the supplier is owed' })
  @ApiResponse({ status: 409, description: "The supplier's invoice number is already recorded." })
  preview(@CurrentUser() user: RequestUser, @Body() dto: CreateStandaloneSupplierBillDto) {
    return this.supplierBills.preview(user, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @TrialDocumentCap('supplier_bills')
  @Post()
  @ApiOperation({ summary: 'Create a supplier bill without a goods receipt (services, expenses, assets), with input GST (idempotent with a key)' })
  @ApiResponse({ status: 409, description: "The supplier's invoice number is already recorded." })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateStandaloneSupplierBillDto, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.supplierBills.create(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @RequirePermission('shop:read')
  @Post('from-gr/:grId/preview')
  @ApiOperation({ summary: 'Work out a bill from a posted goods receipt without saving it: its lines with GST, totals and variance' })
  @ApiResponse({ status: 409, description: 'Goods receipt has already been billed.' })
  previewFromGoodsReceipt(
    @CurrentUser() user: RequestUser,
    @Param('grId', new ParseUUIDPipe()) grId: string,
    @Body() dto: CreateBillFromGoodsReceiptDto,
  ) {
    return this.supplierBills.previewFromGoodsReceipt(user, grId, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @TrialDocumentCap('supplier_bills')
  @Post('from-gr/:grId')
  @ApiOperation({ summary: "Create a supplier bill from a posted goods receipt, optionally at the supplier's own prices, with input GST" })
  @ApiResponse({ status: 409, description: "Goods receipt has already been billed, or the supplier's invoice number is already recorded." })
  createFromGoodsReceipt(
    @CurrentUser() user: RequestUser,
    @Param('grId', new ParseUUIDPipe()) grId: string,
    @Body() dto: CreateBillFromGoodsReceiptDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.supplierBills.createFromGoodsReceipt(user, grId, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @RequirePermission('shop:read')
  @Get(':id')
  @ApiOperation({ summary: 'Get a supplier bill by id' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.supplierBills.get(user, id);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @RequireStepUp()
  @Post(':id/void')
  @ApiOperation({ summary: 'Void an unpaid issued supplier bill' })
  @ApiResponse({ status: 400, description: 'Bill has payments or is not in ISSUED status.' })
  voidBill(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VoidSupplierBillDto,
  ) {
    return this.supplierBills.voidBill(user, id, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post(':id/send')
  @ApiOperation({ summary: 'Email supplier bill to supplier (with PDF attachment)' })
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.supplierBills.sendToSupplier(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }
}
