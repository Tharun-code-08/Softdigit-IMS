import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Headers, Param, Patch, Post, Query, Res, ServiceUnavailableException } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { BadRequestException, HttpException } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { SkipEnvelope } from '../../common/decorators/skip-envelope.decorator';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { DocumentPdfService } from '../../common/pdf/document-pdf.service';
import { CreatePurchaseOrderDto } from './dto/create-purchase-order.dto';
import { UpdatePurchaseOrderDto } from './dto/update-purchase-order.dto';
import { ListPurchaseOrdersDto } from './dto/list-purchase-orders.dto';
import { PurchaseOrdersService } from './purchase-orders.service';
import { PoCancelService } from './po-cancel.service';
import { CancelPurchaseOrderDto, RequestPoCancelDto, ConfirmPoCancelDto } from './dto/cancel-purchase-order.dto';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { ModuleFields, ModuleFieldsWrite } from '../../common/config/module-fields.interceptor';
import { CustomFieldsWrite } from '../../common/config/custom-field-values';
import { CustomFieldsFilter } from '../../common/config/custom-field-values';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';

@ApiTags('purchase-orders')
@ApiBearerAuth()
@RequiresModule('purchase-orders')
@ModuleFields('purchase-orders')
@Controller('purchase-orders')
export class PurchaseOrdersController {
  constructor(
    private readonly service: PurchaseOrdersService,
    private readonly poCancel: PoCancelService,
    private readonly documentPdf: DocumentPdfService,
  ) {}

  @RequirePermission('purchase_order:read')
  @CustomFieldsFilter()
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query() query: ListPurchaseOrdersDto,
  ) {
    return this.service.list(user, query);
  }

  @RequirePermission('purchase_order:create')
  @ModuleFieldsWrite('create')
  @CustomFieldsWrite('create')
  @TrialDocumentCap('purchase_orders')
  @Post()
  async create(
    @CurrentUser() user: RequestUser,
    @Body() dto: CreatePurchaseOrderDto,
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    const payload = {
      ...dto,
      idempotencyKey: dto.idempotencyKey ?? idempotencyKey,
      // Keep create+send behavior deterministic by confirming before send.
      confirmOnSend: dto.confirmOnSend ?? dto.sendToSupplier ?? false,
    };
    const po = await this.service.create(user, payload);
    if (!dto.sendToSupplier) {
      return po;
    }
    const emailDelivery = await this.service.sendToSupplierSafe(user, po.id);
    return { ...po, emailDelivery };
  }

  @RequirePermission('purchase_order:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id') id: string) {
    return this.service.get(user, id);
  }

  @RequirePermission('purchase_order:create')
  @ModuleFieldsWrite('update')
  @CustomFieldsWrite('update')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: UpdatePurchaseOrderDto,
    @Headers('if-unmodified-since') ifUnmodifiedSince?: string,
  ) {
    return this.service.update(user, id, {
      ...dto,
      ifUnmodifiedSince: dto.ifUnmodifiedSince ?? ifUnmodifiedSince,
    });
  }

  @RequirePermission('purchase_order:create')
  @RequireStepUp()
  @Post(':id/confirm')
  confirm(@CurrentUser() user: RequestUser, @Param('id') id: string, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.service.confirm(user, id, idempotencyKey);
  }

  @RequirePermission('purchase_order:create')
  @Post(':id/cancel/request')
  requestCancel(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: RequestPoCancelDto) {
    return this.poCancel.requestCancel(user, id, dto.reason);
  }

  @RequirePermission('purchase_order:create')
  @Post(':id/cancel/confirm')
  confirmCancel(@CurrentUser() user: RequestUser, @Param('id') id: string, @Body() dto: ConfirmPoCancelDto) {
    return this.poCancel.confirmCancel(user, id, dto.reason, dto.otp);
  }

  @RequirePermission('purchase_order:create')
  @Post(':id/cancel')
  cancel(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Body() dto: CancelPurchaseOrderDto = {},
    @Headers('x-idempotency-key') idempotencyKey?: string,
  ) {
    return this.service.cancel(user, id, idempotencyKey, dto?.reason);
  }

  @RequireAnyPermission('purchase_order:create', 'purchase_order:approve')
  @Post(':id/send')
  send(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.service.sendToSupplier(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }

  @SkipEnvelope()
  @RequirePermission('purchase_order:read')
  @Get(':id/export-pdf')
  async exportPdf(
    @CurrentUser() user: RequestUser,
    @Param('id') id: string,
    @Res() res: Response,
  ) {
    try {
      const result = await this.documentPdf.renderWithRetry(() =>
        this.documentPdf.renderPurchaseOrderPdf(user, id),
      );
      res.set({
        'Content-Type': result.contentType,
        'Content-Disposition': `attachment; filename="${result.filename}"`,
        'Content-Length': result.buffer.length,
      });
      res.send(result.buffer);
    } catch (err) {
      if (err instanceof HttpException) throw err;
      const message = err instanceof Error ? err.message.trim() : String(err);
      const lower = message.toLowerCase();
      if (
        lower.includes('pdf engine') ||
        lower.includes('chromium') ||
        lower.includes('could not render pdf')
      ) {
        throw new ServiceUnavailableException(message || 'Could not generate PDF');
      }
      throw new BadRequestException(message || 'Could not generate PDF');
    }
  }
}
