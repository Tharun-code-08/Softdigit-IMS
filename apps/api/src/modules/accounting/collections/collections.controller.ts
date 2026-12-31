import { Body, Controller, Get, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { SendDocumentEmailDto } from '../../document-email/dto/send-document-email.dto';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsBoolean, IsEmail, IsIn, IsISO8601, IsNumber, IsOptional, IsString, IsUUID, MaxLength, Min } from 'class-validator';
import type { Response } from 'express';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { CollectionsService } from './collections.service';
import { RequiresPlanFeature } from '../../billing/decorators/requires-plan-feature.decorator';
import { SaveKey } from '../../../common/decorators/save-key.decorator';

export class StatementPeriodDto {
  @ApiPropertyOptional({ example: '2026-10-01', description: 'Defaults to the first of this month' })
  @IsOptional()
  @IsISO8601({ strict: true })
  from?: string;

  @ApiPropertyOptional({ example: '2026-10-31', description: 'Defaults to today' })
  @IsOptional()
  @IsISO8601({ strict: true })
  to?: string;
}

/** The period of one party's statement, and whether to only draft the email (nothing is sent). */
export class StatementSendQueryDto extends StatementPeriodDto {
  @ApiPropertyOptional({ description: 'true returns the email without sending it' })
  @IsOptional()
  @IsIn(['true', 'false'])
  draft?: string;
}

export class StatementRunDto extends StatementPeriodDto {
  @ApiPropertyOptional({ description: "Only this shop's customers" })
  @IsOptional()
  @IsUUID()
  shopId?: string;

  @ApiPropertyOptional({ description: 'Also send customers with no balance and no entries in the period' })
  @IsOptional()
  @IsBoolean()
  includeZero?: boolean;
}

export class PaymentRequestDto {
  @ApiProperty()
  @IsUUID()
  invoiceId!: string;

  @ApiPropertyOptional({ description: "Defaults to the invoice's open balance" })
  @IsOptional()
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @ApiPropertyOptional({ description: "Defaults to the customer's email" })
  @IsOptional()
  @IsEmail()
  recipient?: string;

  @ApiPropertyOptional({ example: 'UPI: shop@okbank' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;
}

export class ListPaymentRequestsDto {
  @ApiPropertyOptional()
  @IsOptional()
  @IsUUID()
  invoiceId?: string;
}

/** Statements and payment requests: reading needs accounting:read; sending them needs accounting:post. */
@ApiTags('accounting')
@ApiBearerAuth()
@RequiresModule('accounting')
// Pro and Plus: the everyday accounting a trial does not include. Reads stay open after a downgrade.
@RequiresPlanFeature('accounting_standard')
@Controller('accounting')
export class CollectionsController {
  constructor(private readonly collections: CollectionsService) {}

  @RequirePermission('accounting:read')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @Get('statements/:customerId/pdf')
  @ApiOperation({ summary: "A customer's statement of account as a PDF" })
  async statementPdf(@CurrentUser() user: RequestUser, @Param('customerId', new ParseUUIDPipe()) customerId: string, @Query() query: StatementPeriodDto, @Res() res: Response) {
    const pdf = await this.collections.statementPdf(user, requireCompanyId(user), customerId, query.from, query.to);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${pdf.filename}"`, 'Content-Length': pdf.buffer.length });
    res.send(pdf.buffer);
  }

  /** Mobile roadmap A13: a supplier's statement as a PDF, guarded like the customer one. */
  @RequirePermission('accounting:read')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @Get('statements/suppliers/:supplierId/pdf')
  @ApiOperation({ summary: "A supplier's statement of account as a PDF" })
  async supplierStatementPdf(@CurrentUser() user: RequestUser, @Param('supplierId', new ParseUUIDPipe()) supplierId: string, @Query() query: StatementPeriodDto, @Res() res: Response) {
    const pdf = await this.collections.supplierStatementPdf(user, requireCompanyId(user), supplierId, query.from, query.to);
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${pdf.filename}"`, 'Content-Length': pdf.buffer.length });
    res.send(pdf.buffer);
  }

  @RequirePermission('accounting:post')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @Post('statements/:customerId/send')
  @ApiOperation({ summary: "Email a customer their statement of account, with its PDF (?draft=true returns the email without sending it)" })
  sendStatement(
    @CurrentUser() user: RequestUser,
    @Param('customerId', new ParseUUIDPipe()) customerId: string,
    @Query() query: StatementSendQueryDto,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.collections.sendCustomerStatement(user, requireCompanyId(user), customerId, query, { draft: query.draft === 'true', compose: body });
  }

  @RequirePermission('accounting:post')
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @Post('statements/suppliers/:supplierId/send')
  @ApiOperation({ summary: "Email a supplier the statement of what is owed to them, with its PDF (?draft=true returns the email without sending it)" })
  sendSupplierStatement(
    @CurrentUser() user: RequestUser,
    @Param('supplierId', new ParseUUIDPipe()) supplierId: string,
    @Query() query: StatementSendQueryDto,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.collections.sendSupplierStatement(user, requireCompanyId(user), supplierId, query, { draft: query.draft === 'true', compose: body });
  }

  @RequirePermission('accounting:read')
  @Get('statement-runs')
  @ApiOperation({ summary: 'Statement runs, newest first' })
  runs(@CurrentUser() user: RequestUser) {
    return this.collections.listRuns(requireCompanyId(user));
  }

  @RequirePermission('accounting:post')
  @Throttle({ global: { ttl: 60_000, limit: 3 } })
  @Post('statement-runs')
  @ApiOperation({ summary: 'Email every customer with something to report their statement for the period' })
  runStatements(@CurrentUser() user: RequestUser, @Body() dto: StatementRunDto) {
    return this.collections.runStatements(user, requireCompanyId(user), dto);
  }

  @RequirePermission('accounting:read')
  @Get('statement-runs/:id')
  @ApiOperation({ summary: 'A statement run and what happened for each customer' })
  run(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.collections.getRun(requireCompanyId(user), id);
  }

  @RequirePermission('accounting:read')
  @Get('payment-requests')
  @ApiOperation({ summary: 'Payment requests, newest first (PAID once the invoice is)' })
  requests(@CurrentUser() user: RequestUser, @Query() query: ListPaymentRequestsDto) {
    return this.collections.requests(requireCompanyId(user), { invoiceId: query.invoiceId });
  }

  @RequirePermission('accounting:post')
  @Post('payment-requests')
  @ApiOperation({ summary: 'Email a customer asking them to pay an invoice' })
  requestPayment(@CurrentUser() user: RequestUser, @Body() dto: PaymentRequestDto, @SaveKey() idempotencyKey?: string) {
    return this.collections.requestPayment(user, requireCompanyId(user), dto, idempotencyKey);
  }

  @RequirePermission('accounting:post')
  @Post('payment-requests/:id/cancel')
  @ApiOperation({ summary: 'Cancel an open payment request' })
  cancelRequest(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.collections.cancelRequest(user, requireCompanyId(user), id);
  }
}
