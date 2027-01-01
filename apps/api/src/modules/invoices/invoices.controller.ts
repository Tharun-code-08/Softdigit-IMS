import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateInvoiceDto, ExportDetailsDto } from './dto/create-invoice.dto';
import { ListInvoicesDto } from './dto/list-invoices.dto';
import { VoidInvoiceDto } from './dto/void-invoice.dto';
import { InvoicesService } from './invoices.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { ModuleFields, ModuleFieldsWrite } from '../../common/config/module-fields.interceptor';
import { CustomFieldsWrite } from '../../common/config/custom-field-values';
import { CustomFieldsFilter } from '../../common/config/custom-field-values';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';

@ApiTags('invoices')
@ApiBearerAuth()
@RequiresModule('invoices')
@ModuleFields('invoices')
@Controller('invoices')
export class InvoicesController {
  constructor(private readonly invoices: InvoicesService) {}

  @RequirePermission('shop:read')
  @CustomFieldsFilter()
  @Get()
  @ApiOperation({ summary: 'List invoices (paginated, shop-scoped, filterable)' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListInvoicesDto) {
    return this.invoices.list(user, query);
  }

  /** Before :id. The books' own list needs accounting:read, which a counter person lacks. */
  @RequireAnyPermission('shop:write', 'billing:write')
  @Get('payment-terms')
  @ApiOperation({ summary: 'The payment terms an invoice can name (empty until the books are set up)' })
  paymentTerms(@CurrentUser() user: RequestUser) {
    return this.invoices.paymentTerms(user);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post('preview')
  @ApiOperation({ summary: "Work out an invoice of its own lines without saving it: the server's prices, GST, totals, due date and any credit-limit warning" })
  preview(@CurrentUser() user: RequestUser, @Body() dto: CreateInvoiceDto) {
    return this.invoices.preview(user, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @ModuleFieldsWrite('create')
  @CustomFieldsWrite('create')
  @TrialDocumentCap('invoices')
  @Post()
  @ApiOperation({ summary: 'Create an invoice (optionally linked to a sales order)' })
  @ApiResponse({ status: 409, description: 'Sales order has already been invoiced.' })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateInvoiceDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.invoices.create(user, {
      ...dto,
      idempotencyKey: dto.idempotencyKey ?? idempotencyKey,
    });
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post(':id/send')
  @ApiOperation({ summary: 'Email invoice to customer (with PDF attachment)' })
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.invoices.sendToCustomer(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @RequireStepUp()
  @Post(':id/void')
  @ApiOperation({ summary: 'Void an unpaid, uncredited invoice (kept with status VOID)' })
  voidInvoice(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: VoidInvoiceDto,
  ) {
    return this.invoices.voidInvoice(user, id, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Patch(':id/export-details')
  @ApiOperation({ summary: "An export's port, shipping bill and country of destination, added once customs give them (the books do not change)" })
  updateExportDetails(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: ExportDetailsDto) {
    return this.invoices.updateExportDetails(user, id, dto);
  }

  @RequirePermission('shop:read')
  @Get(':id')
  @ApiOperation({ summary: 'Get an invoice by id' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.invoices.get(user, id);
  }
}
