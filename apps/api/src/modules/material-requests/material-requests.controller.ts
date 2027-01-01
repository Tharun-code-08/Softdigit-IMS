import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreateMaterialRequestDto, ListMaterialRequestsDto, MakePurchaseOrderDto, MakeTransferDto, ReorderCheckDto, SubmitMaterialRequestDto, UpdateMaterialRequestDto } from './dto/material-request.dto';
import { MaterialRequestsService } from './material-requests.service';

const uuid = new ParseUUIDPipe();

/**
 * B3.3a: material requests, part of buying. Shop staff raise them (shop:write or material_request:write) for their own shops; the approval is
 * decided in the approvals inbox.
 */
@ApiTags('material-requests')
@ApiBearerAuth()
@RequiresModule('purchase-orders')
@Controller('material-requests')
export class MaterialRequestsController {
  constructor(private readonly service: MaterialRequestsService) {}

  @RequireAnyPermission('shop:read', 'material_request:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: ListMaterialRequestsDto) {
    return this.service.list(user, query);
  }

  /** Mobile 3.3: who a request can be sent to for approval (staff cannot read the people list). */
  @RequireAnyPermission('shop:write', 'material_request:write')
  @Get('approvers')
  approvers(@CurrentUser() user: RequestUser) {
    return this.service.approvers(user);
  }

  @RequireAnyPermission('shop:read', 'material_request:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.get(user, id);
  }

  /** B3.3b: raises requests now for products at or below their reorder level (the nightly check, on demand). */
  @RequirePermission('shop:write')
  @Post('reorder-check')
  reorderCheck(@CurrentUser() user: RequestUser, @Query() query: ReorderCheckDto) {
    return this.service.reorderCheck(user, query.shop_id);
  }

  @RequireAnyPermission('shop:write', 'material_request:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateMaterialRequestDto, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.service.create(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @RequireAnyPermission('shop:write', 'material_request:write')
  @Put(':id')
  update(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: UpdateMaterialRequestDto) {
    return this.service.update(user, id, dto);
  }

  @RequireAnyPermission('shop:write', 'material_request:write')
  @Post(':id/submit')
  submit(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SubmitMaterialRequestDto) {
    return this.service.submit(user, id, dto.approverId);
  }

  /** B3.3c: a draft purchase order for what is still to order (counts against the request). */
  @RequirePermission('purchase_order:create')
  @Post(':id/purchase-order')
  makePurchaseOrder(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: MakePurchaseOrderDto) {
    return this.service.makePurchaseOrder(user, id, dto.supplier.trim());
  }

  /** B3.3c: a draft RFQ for what is still to order (a purchase order made from it counts against the request). */
  @RequirePermission('rfq:write')
  @Post(':id/rfq')
  makeRfq(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.makeRfq(user, id);
  }

  /** B3.3c: a draft stock transfer from another shop for what is still to move (counts against the request). */
  @RequirePermission('stock_transfer:create')
  @Post(':id/transfer')
  makeTransfer(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: MakeTransferDto) {
    return this.service.makeTransfer(user, id, dto.fromShopId);
  }

  @RequireAnyPermission('shop:write', 'material_request:write')
  @Post(':id/cancel')
  cancel(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.service.cancel(user, id);
  }
}
