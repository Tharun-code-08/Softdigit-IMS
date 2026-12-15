import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query, Res, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { PlatformStepUpGuard, RequirePlatformStepUp } from '@/common/auth/platform-step-up';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { ChangePeriodDto, IssueCreditNoteDto, PeriodPreviewDto, RecordRefundDto, RefundPreviewDto, RegisterQueryDto } from './platform-lifecycle.dto';
import { PlatformMoneyService } from './platform-money.service';

/**
 * Money fixes in the Control Center (release 13): record refunds, issue credit notes (off until the CA approves), end
 * or shorten a paid period, and the monthly invoice register. Changes need a reason, a per-dialog requestId and a
 * step-up pass; previews and reads do not.
 */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 60 } })
export class PlatformMoneyController {
  constructor(private readonly money: PlatformMoneyService) {}

  @Post('tenants/:companyId/billing/payments/:paymentId/refund-preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'What refunding or crediting an amount of this payment means: GST split, what is left (changes nothing)' })
  refundPreview(@Param('companyId', ParseUUIDPipe) companyId: string, @Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() dto: RefundPreviewDto) {
    return this.money.refundPreview(companyId, paymentId, dto.amountPaise);
  }

  @Post('tenants/:companyId/billing/payments/:paymentId/refunds')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @RequirePlatformStepUp()
  @UseGuards(PlatformStepUpGuard)
  @ApiOperation({ summary: 'Record a refund made in Razorpay or by bank transfer (moves no money); step-up' })
  recordRefund(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() dto: RecordRefundDto) {
    return this.money.recordRefund(companyId, paymentId, admin, dto);
  }

  @Post('tenants/:companyId/billing/payments/:paymentId/credit-notes')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @RequirePlatformStepUp()
  @UseGuards(PlatformStepUpGuard)
  @ApiOperation({ summary: 'Issue a credit note with a reason; never more than was paid; off until PLATFORM_CREDIT_NOTES_ENABLED; step-up' })
  creditNote(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Param('paymentId', ParseUUIDPipe) paymentId: string, @Body() dto: IssueCreditNoteDto) {
    return this.money.issueCreditNote(companyId, paymentId, admin, dto);
  }

  @Post('tenants/:companyId/billing/period/preview')
  @HttpCode(200)
  @ApiOperation({ summary: 'What ending or shortening the paid period would change (changes nothing)' })
  periodPreview(@Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: PeriodPreviewDto) {
    return this.money.periodPreview(companyId, dto.endsAt);
  }

  @Post('tenants/:companyId/billing/period')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @RequirePlatformStepUp()
  @UseGuards(PlatformStepUpGuard)
  @ApiOperation({ summary: 'End or shorten the paid period (moves no money; the workspace is told); step-up' })
  changePeriod(@CurrentUser() admin: RequestUser, @Param('companyId', ParseUUIDPipe) companyId: string, @Body() dto: ChangePeriodDto) {
    return this.money.changePeriod(companyId, admin, dto);
  }

  @Get('billing/invoice-register')
  @ApiOperation({ summary: 'Every invoice and credit note issued in a month (India time), with the GST split and totals' })
  register(@Query() q: RegisterQueryDto) {
    return this.money.register(q.month);
  }

  @Get('billing/invoice-register/export')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: "The month's invoice register as CSV (audited)" })
  async registerCsv(@CurrentUser() admin: RequestUser, @Query() q: RegisterQueryDto, @Res() res: Response) {
    const { csv, filename } = await this.money.registerCsv(q.month, admin);
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.setHeader('Cache-Control', 'no-store');
    return res.send(`\uFEFF${csv}`);
  }
}
