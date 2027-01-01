import { Body, Controller, Delete, Get, Headers, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { AcceptSalesQuotationDto } from './dto/accept-sales-quotation.dto';
import { CreateSalesQuotationDto } from './dto/create-sales-quotation.dto';
import { UpdateSalesQuotationDto } from './dto/update-sales-quotation.dto';
import { SalesQuotationsService } from './sales-quotations.service';
import { RequiresModule } from '../../common/config/requires-module.decorator';

@ApiTags('sales-quotations')
@ApiBearerAuth()
@RequiresModule('sales-quotations')
@Controller('sales-quotations')
export class SalesQuotationsController {
  constructor(private readonly salesQuotations: SalesQuotationsService) {}

  @RequirePermission('shop:read')
  @Get()
  list(
    @CurrentUser() user: RequestUser,
    @Query('customer_id') customerId?: string,
  ) {
    return this.salesQuotations.list(user, customerId);
  }

  @RequirePermission('shop:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesQuotations.view(user, id);
  }

  @RequirePermission('shop:write')
  @Post('preview')
  preview(@CurrentUser() user: RequestUser, @Body() dto: CreateSalesQuotationDto) {
    return this.salesQuotations.preview(user, dto);
  }

  @RequirePermission('shop:write')
  @Post()
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateSalesQuotationDto, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.salesQuotations.create(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @RequirePermission('shop:write')
  @Patch(':id')
  update(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Body() dto: UpdateSalesQuotationDto,
  ) {
    return this.salesQuotations.update(user, id, dto);
  }

  @RequirePermission('shop:write')
  @Delete(':id')
  @ApiOperation({ summary: 'Delete a draft quotation' })
  remove(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesQuotations.remove(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/send')
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.salesQuotations.sendEmail(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }

  @RequirePermission('shop:write')
  @Post(':id/resend')
  @ApiOperation({ summary: 'Resend revised quotation after customer pricing request' })
  resend(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesQuotations.resend(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel quotation (customer request or awaiting response)' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.salesQuotations.cancel(user, id);
  }

  @RequirePermission('shop:write')
  @Post(':id/accept')
  accept(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto?: AcceptSalesQuotationDto) {
    return this.salesQuotations.accept(user, id, dto);
  }

  @RequirePermission('shop:write')
  @Post(':id/convert-to-sales-order')
  @ApiOperation({ summary: 'Convert quotation to a draft sales order' })
  convertToSalesOrder(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
  ) {
    return this.salesQuotations.convertToSalesOrder(user, id);
  }
}
