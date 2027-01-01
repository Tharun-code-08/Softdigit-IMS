import { RequireStepUp } from '../../common/auth/step-up';
import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiQuery, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CreditNotesService } from './credit-notes.service';
import { CreateCreditNoteDto, ListCreditNotesDto, VoidCreditNoteDto } from './dto/credit-note.dto';
import { SendDocumentEmailDto } from '../document-email/dto/send-document-email.dto';
import { RequireAnyPermission } from '../../common/decorators/require-any-permission.decorator';
import { TrialDocumentCap } from '../billing/decorators/trial-document-cap.decorator';
import { parsePaperSize } from '../../common/pdf/paper-size';

/** Credit notes: listed and read like invoices; made (without a return) and voided by those who make invoices. */
@ApiTags('credit-notes')
@ApiBearerAuth()
@RequiresModule('invoices')
@Controller('credit-notes')
export class CreditNotesController {
  constructor(private readonly creditNotes: CreditNotesService) {}

  @RequirePermission('shop:read')
  @Get()
  @ApiOperation({ summary: 'Credit notes, newest first (from returns and made on their own): page by page with take or cursor, else the newest 200' })
  list(@CurrentUser() user: RequestUser, @Query() query: ListCreditNotesDto) {
    return this.creditNotes.list(user, query);
  }

  @RequirePermission('shop:read')
  @Get(':id')
  @ApiOperation({ summary: 'A credit note with its lines' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.creditNotes.get(user, id);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post('preview')
  @ApiOperation({ summary: 'Work out a credit note without saving it: its lines with GST, totals and how much settles its invoice' })
  preview(@CurrentUser() user: RequestUser, @Body() dto: CreateCreditNoteDto) {
    return this.creditNotes.preview(user, dto);
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @TrialDocumentCap('invoices')
  @RequireStepUp()
  @Post()
  @ApiOperation({ summary: 'Make a credit note without a return (price adjustment, discount), with lines and GST (idempotent with a key)' })
  create(@CurrentUser() user: RequestUser, @Body() dto: CreateCreditNoteDto, @Headers('x-idempotency-key') idempotencyKey?: string) {
    return this.creditNotes.create(user, { ...dto, idempotencyKey: dto.idempotencyKey ?? idempotencyKey });
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @Post(':id/send')
  @ApiOperation({ summary: 'Email the credit note to the customer, with its PDF (?draft=true returns the email without sending it)' })
  send(
    @CurrentUser() user: RequestUser,
    @Param('id', new ParseUUIDPipe()) id: string,
    @Query('resend') resend?: string,
    @Query('draft') draft?: string,
    @Body() body?: SendDocumentEmailDto,
  ) {
    return this.creditNotes.sendToCustomer(user, id, { resend: resend === 'true', draft: draft === 'true', compose: body });
  }

  @RequireAnyPermission('shop:write', 'billing:write')
  @RequireStepUp()
  @Post(':id/void')
  @ApiOperation({ summary: 'Void a credit note made without a return that has not been applied' })
  void(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: VoidCreditNoteDto) {
    return this.creditNotes.void(user, id, dto.reason);
  }

  @RequirePermission('shop:read')
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @Get(':id/pdf')
  @ApiOperation({ summary: 'The credit note as a PDF' })
  @ApiQuery({ name: 'paper', required: false, description: "half-a4 or a4; the company's invoice paper when omitted" })
  async pdf(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response, @Query('paper') paper?: string) {
    const result = await this.creditNotes.pdf(user, id, parsePaperSize(paper));
    res.set({ 'Content-Type': 'application/pdf', 'Content-Disposition': `attachment; filename="${result.filename}"`, 'Content-Length': result.buffer.length });
    res.send(result.buffer);
  }
}
