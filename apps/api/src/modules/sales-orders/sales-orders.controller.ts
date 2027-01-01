import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateSalesOrderDto } from './dto/create-sales-order.dto';
import { FulfillSalesOrderDto, FulfillSalesOrderItemDto } from './dto/fulfill-sales-order-item.dto';
import { ListSalesOrdersDto } from './dto/list-sales-orders.dto';
import { UpdateSalesOrderDto } from './dto/update-sales-order.dto';
import { SalesOrdersService } from './sales-orders.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { ModuleFields, ModuleFieldsWrite } from '../../common/config/module-fields.interceptor';
import { CustomFieldsWrite } from '../../common/config/custom-field-values';
import { CustomFieldsFilter } from '../../common/config/custom-field-values';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';

@ApiTags('sales-orders')
@ApiBearerAuth()
@RequiresModule('sales')
@ModuleFields('sales')
@Controller('sales-orders')
export class SalesOrdersController {
  constructor(private readonly salesOrders: SalesOrdersService) {}

  @RequirePermission('shop:read')
  @CustomFieldsFilter()
  @Get()
  @ApiOperation({ summary: 'List sales orders (paginated, shop-scoped, filterable)' })
  @ApiResponse({ status: 200, description: 'Page of sales orders with cursor-pagination meta.' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListSalesOrdersDto) {
    return this.salesOrders.list(user, query);
  }

  @RequirePermission('shop:write')
  @Post('preview')
  @ApiOperation({ summary: "Work out a sales order without saving it: the server's prices, GST and totals" })
  preview(@CurrentUser() user: RequestUser, @Body() dto: CreateSalesOrderDto) {
    return this.salesOrders.preview(user, dto);
  }

  @RequirePermission('shop:write')
  @ModuleFieldsWrite('create')
  @CustomFieldsWrite('create')
  @TrialDocumentCap('sales_orders')
  @Post()
  @ApiOperation({ summary: 'Create a sales order (DRAFT)' })
  @ApiResponse({ status: 201, description: 'The created sales order with line items.' })
  create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreateSalesOrderDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.salesOrders.create(user, {
      ...dto,
      idempotencyKey: dto.idempotencyKey ?? idempotencyKey,
    });
  }

  @RequirePermission('shop:read')
  @Get(':id')
  @ApiOperation({ summary: 'Get a sales order by id' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesOrders.get(user, id);
  }

  @RequirePermission('shop:write')
  @ModuleFieldsWrite('update')
  @CustomFieldsWrite('update')
  @Patch(':id')
  @ApiOperation({ summary: 'Update a DRAFT sales order' })
  @ApiResponse({ status: 409, description: 'RECORD_CHANGED: the order is no longer as it was at If-Unmodified-Since, or no longer a draft.' })
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSalesOrderDto,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    return this.salesOrders.update(user, id, dto, ifUnmodifiedSince);
  }

  @RequirePermission('shop:write')
  @Post(':id/preview')
  @ApiOperation({ summary: 'Work out a DRAFT sales order with these changes without saving them' })
  previewUpdate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: UpdateSalesOrderDto) {
    return this.salesOrders.previewUpdate(user, id, dto);
  }

  @RequirePermission('shop:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a DRAFT sales order' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesOrders.remove(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/confirm')
  @ApiOperation({ summary: 'Confirm a DRAFT sales order' })
  @ApiResponse({ status: 200, description: 'Sales order with status=CONFIRMED.' })
  @ApiResponse({ status: 409, description: 'State transitioned concurrently.' })
  confirm(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesOrders.confirm(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/send')
  @ApiOperation({ summary: 'Email sales order to customer (with PDF attachment)' })
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.salesOrders.sendToCustomer(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }

  @RequirePermission('shop:write')
  @Post(':id/cancel')
  @ApiOperation({ summary: 'B3.5a: cancel a confirmed order nothing has shipped on or been invoiced against; releases reserved stock' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesOrders.cancel(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/close')
  @ApiOperation({ summary: 'B3.5a: close a part-shipped order short; releases the stock still reserved' })
  closeShort(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesOrders.closeShort(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/fulfill')
  @ApiOperation({ summary: 'Fulfill a CONFIRMED sales order (issues stock)' })
  @ApiResponse({ status: 200, description: 'Sales order with status=FULFILLED.' })
  @ApiResponse({ status: 409, description: 'Already fulfilled or modified concurrently.' })
  @ApiResponse({ status: 422, description: 'Insufficient stock for one or more lines.' })
  fulfill(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: FulfillSalesOrderDto = {}) {
    return this.salesOrders.fulfill(user, id, Object.fromEntries((dto?.lines ?? []).map((l) => [l.itemId, l.serialNumbers])));
  }

  @RequirePermission('shop:write')
  @Post(':id/items/:itemId/fulfill')
  @ApiOperation({ summary: 'Ship part of one line of a CONFIRMED sales order (issues stock); the rest stays on backorder' })
  @ApiResponse({ status: 200, description: 'Sales order with fulfillmentStatus PARTIAL, or FULL once every line is shipped.' })
  @ApiResponse({ status: 400, description: 'More than remains on the line, or not enough stock.' })
  @ApiResponse({ status: 409, description: 'The line was shipped concurrently; retry.' })
  fulfillItem(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Param('itemId', new ParseUUIDPipe()) itemId: string,
    @Body() dto: FulfillSalesOrderItemDto,
  ) {
    return this.salesOrders.fulfillItem(user, id, itemId, dto.quantity, dto.serialNumbers);
  }
}
