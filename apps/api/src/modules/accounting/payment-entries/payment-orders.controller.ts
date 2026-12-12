import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsISO8601, IsNotEmpty, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min, ValidateNested } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { MAX_ORDER_LINES, PaymentOrdersService } from './payment-orders.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';

export class PaymentOrderLineDto {
  @ApiProperty()
  @IsUUID()
  supplierBillId!: string;

  @ApiPropertyOptional({ description: "Defaults to the bill's open balance" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;
}

export class CreatePaymentOrderDto {
  @ApiPropertyOptional({ description: 'The shop the money is paid from; defaults to yours, then the first bill’s' })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ example: '2026-11-20', description: 'Defaults to today' })
  @IsOptional()
  @IsISO8601({ strict: true })
  postingDate?: string;

  @ApiProperty({ example: 'Bank transfer' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(60)
  method!: string;

  @ApiPropertyOptional({ description: 'The bank or cash account paid from; defaults to the one for the method' })
  @IsOptional()
  @IsUUID()
  accountId?: string;

  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(500)
  remarks?: string;

  @ApiProperty({ type: [PaymentOrderLineDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_LINES)
  @ValidateNested({ each: true })
  @Type(() => PaymentOrderLineDto)
  lines!: PaymentOrderLineDto[];
}

export class SubmitPaymentOrderDto {
  @ApiPropertyOptional({ description: 'Who approves payment entries at or above the payment approval threshold' })
  @IsOptional()
  @IsUUID()
  approverId?: string;
}

export class PayableBillsQueryDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  supplierId?: string;
}

/** Payment orders: reading needs accounting:read; making, paying and cancelling them need accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Advanced accounting: Starter and Growth. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_advanced')
@Controller('accounting/payment-orders')
export class PaymentOrdersController {
  constructor(private readonly orders: PaymentOrdersService) {}

  @RequirePermission('accounting:read')
  @Get()
  @ApiOperation({ summary: 'Payment orders, newest first' })
  list(@CurrentUser() user: RequestUser) {
    return this.orders.list(requireCompanyId(user));
  }

  @RequirePermission('accounting:read')
  @Get('payable')
  @ApiOperation({ summary: 'Supplier bills with something left to pay, oldest due first' })
  payable(@CurrentUser() user: RequestUser, @Query() query: PayableBillsQueryDto) {
    return this.orders.payable(requireCompanyId(user), query.supplierId);
  }

  @RequirePermission('accounting:read')
  @Get(':id')
  @ApiOperation({ summary: 'A payment order, its bills by supplier, and the payment entries once paid' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.orders.get(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:read')
  // Downloading a report starts at Pro; the trial reads it on screen.
  @RequiresPlanFeature('report_export', { reads: true })
  @Get(':id/csv')
  @ApiOperation({ summary: 'The bank upload file: one row per supplier with bank details and amount' })
  async csv(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const file = await this.orders.csv(requireCompanyId(user), id);
    res.set({ 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="${file.filename}"` });
    res.send(file.content);
  }

  @RequirePermission('accounting:post')
  @Post()
  @ApiOperation({ summary: 'A draft payment order for the bills picked' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreatePaymentOrderDto) {
    return this.orders.create(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:post')
  @Post(':id/submit')
  @ApiOperation({ summary: 'Pay the order: one payment entry per supplier, allocated to its bills' })
  submit(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SubmitPaymentOrderDto) {
    return this.orders.submit(user, requireCompanyId(user), id, dto.approverId);
  }

  @RequirePermission('accounting:post')
  @Post(':id/cancel')
  @ApiOperation({ summary: 'Cancel a draft payment order' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.orders.cancel(user, requireCompanyId(user), id);
  }
}
