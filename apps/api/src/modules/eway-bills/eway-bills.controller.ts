import { RequireStepUp } from '../../common/auth/step-up';
import { Controller, Get, Headers, Post, Patch, Body, Param, Query, UseGuards, HttpCode, HttpStatus, Res, ParseUUIDPipe } from '@nestjs/common';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { JwtAuthGuard } from '@/common/guards/jwt-auth.guard';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import { RequirePermission } from '@/common/decorators/require-permission.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { EwayBillsService } from './eway-bills.service';
import { EwayBillPortalService } from './eway-bill-portal.service';
import {
  CreateEwayBillDto,
  UpdateEwayBillDto,
  GenerateFromInvoiceDto,
  GenerateFromDeliveryNoteDto,
  CancelEwayBillDto,
  RecordEwayBillNumberDto,
  EwayBillFilterDto,
  PortalCancelEwayBillDto,
  UpdateEwayVehicleDto,
  ExtendEwayBillDto,
  UpdateEwayTransporterDto,
} from './dto/eway-bill.dto';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { ModuleAccessService } from '../../common/config/module-access.service';
import { RequireAnyPermission } from '@/common/decorators/require-any-permission.decorator';

@ApiTags('E-Way Bills')
@RequiresModule('eway-bills')
@Controller('eway-bills')
@UseGuards(JwtAuthGuard)
@RequirePermission('shop:read')
@ApiBearerAuth()
export class EwayBillsController {
  constructor(
    private readonly service: EwayBillsService,
    private readonly portal: EwayBillPortalService,
    private readonly modules: ModuleAccessService,
  ) {}

  @Get()
  @ApiOperation({ summary: "List e-way bills for the current shop/company, each with whether its shop's GSTIN generates them through the GST portal; page by page with take or cursor, else all of them" })
  async list(@Query() filter: EwayBillFilterDto, @CurrentUser() user: RequestUser) {
    const found = await this.service.list(user, filter);
    const bills = Array.isArray(found) ? found : found.data;
    const portal = await this.portal.statusForShops(bills.map((b) => b.shopId));
    const data = bills.map((b) => ({ ...b, portal: portal.get(b.shopId) ?? null }));
    return Array.isArray(found) ? data : { data, meta: found.meta };
  }

  @Get('stats/summary')
  @ApiOperation({ summary: 'E-way bill counts by status' })
  stats(@CurrentUser() user: RequestUser) {
    return this.service.stats(user);
  }

  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Get(':id/pdf')
  @ApiOperation({ summary: 'Download E-Way Bill as PDF' })
  async downloadPdf(
    @Param('id') id: string,
    @CurrentUser() user: RequestUser,
    @Res() res: Response,
  ) {
    const pdf = await this.service.generatePdf(user, id);
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="eway-bill-${id}.pdf"`);
    res.send(pdf);
  }

  /** Go-live gate 2: the shop's sender details for the hand-made form. Before :id. */
  @Get('dispatch-from')
  @ApiOperation({ summary: "Where a shop's goods leave from: its GSTIN, name, address, PIN code and state" })
  dispatchFrom(@CurrentUser() user: RequestUser, @Query('shopId', new ParseUUIDPipe({ optional: true })) shopId?: string) {
    return this.service.dispatchFrom(user, shopId);
  }

  @Get(':id')
  @ApiOperation({ summary: 'Get a single e-way bill' })
  async get(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    const bill = await this.service.get(user, id);
    const portal = await this.portal.statusForShops([bill.shopId]);
    return { ...bill, portal: portal.get(bill.shopId) ?? null };
  }

  @Post()
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a draft e-way bill' })
  create(@Body() dto: CreateEwayBillDto, @CurrentUser() user: RequestUser) {
    return this.service.create(user, dto);
  }

  @Post('from-delivery-note')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'B3.5d: create a draft e-way bill (delivery challan) from a delivery note' })
  async createFromDeliveryNote(@Body() dto: GenerateFromDeliveryNoteDto, @CurrentUser() user: RequestUser, @Headers('x-idempotency-key') idempotencyKey?: string) {
    // Delivery notes belong to the dispatch module.
    if (user.companyId) await this.modules.assertEnabled(user.companyId, user.shopId ?? null, 'dispatch');
    return this.service.createFromDeliveryNote(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @Post('from-invoice')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a draft e-way bill prefilled from an invoice' })
  async createFromInvoice(@Body() dto: GenerateFromInvoiceDto, @CurrentUser() user: RequestUser, @Headers('x-idempotency-key') idempotencyKey?: string) {
    // E-way bills stand on their own; making one from an invoice also needs invoices switched on.
    if (user.companyId) await this.modules.assertEnabled(user.companyId, user.shopId ?? null, 'invoices');
    return this.service.createFromInvoice(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @Patch(':id')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @ApiOperation({ summary: 'Edit a draft e-way bill' })
  update(
    @Param('id') id: string,
    @Body() dto: UpdateEwayBillDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.service.update(user, id, dto);
  }

  @Post(':id/generate')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Record the EWB number issued by the e-way bill portal' })
  generate(
    @Param('id') id: string,
    @Body() dto: RecordEwayBillNumberDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.service.generate(user, id, dto);
  }

  @Post(':id/cancel')
  @RequireStepUp()
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an e-way bill' })
  cancel(
    @Param('id') id: string,
    @Body() dto: CancelEwayBillDto,
    @CurrentUser() user: RequestUser,
  ) {
    return this.service.cancel(user, id, dto.reason);
  }

  @Post(':id/portal/generate')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Generate a draft on the GST portal through the shop GSTIN's provider" })
  generateOnPortal(@Param('id') id: string, @CurrentUser() user: RequestUser) {
    return this.portal.generate(user, id);
  }

  @Post(':id/portal/cancel')
  @RequireStepUp()
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Cancel an e-way bill generated through the GST portal, there (within 24 hours)' })
  cancelOnPortal(@Param('id') id: string, @Body() dto: PortalCancelEwayBillDto, @CurrentUser() user: RequestUser) {
    return this.portal.cancel(user, id, dto);
  }

  @Patch(':id/portal/vehicle')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @ApiOperation({ summary: 'Change the vehicle (Part B) of an e-way bill generated through the GST portal' })
  updateVehicle(@Param('id') id: string, @Body() dto: UpdateEwayVehicleDto, @CurrentUser() user: RequestUser) {
    return this.portal.updateVehicle(user, id, dto);
  }

  @Post(':id/portal/extend')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: "Extend the validity of an e-way bill generated through the GST portal (within 8 hours of its expiry)" })
  extend(@Param('id') id: string, @Body() dto: ExtendEwayBillDto, @CurrentUser() user: RequestUser) {
    return this.portal.extend(user, id, dto);
  }

  @Patch(':id/portal/transporter')
  @RequireAnyPermission('shop:write', 'eway_bill:write')
  @ApiOperation({ summary: 'Hand an e-way bill generated through the GST portal to another transporter' })
  updateTransporter(@Param('id') id: string, @Body() dto: UpdateEwayTransporterDto, @CurrentUser() user: RequestUser) {
    return this.portal.updateTransporter(user, id, dto);
  }
}
