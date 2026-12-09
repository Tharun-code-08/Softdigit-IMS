import { Body, Controller, Delete, Get, Param, ParseUUIDPipe, Patch, Post, Put, Query, Res } from '@nestjs/common';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequireStepUp } from '../../common/auth/step-up';
import { RequiresModule } from '../../common/config/requires-module.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../common/decorators/require-permission.decorator';
import type { RequestUser } from '../../common/types/request-user';
import { CorrectIntakeDocumentDto, CreateIntakeSenderDto, InboxQueryDto, RejectIntakeDocumentDto, UpdateIntakeSettingsDto } from './dto/intake.dto';
import { IntakeInboxService } from './intake-inbox.service';

/**
 * The WhatsApp Inbox: documents sent on WhatsApp, what was read from them, and their status. Applying one needs the
 * same permissions as entering it on its own screen (checked per document type).
 */
@ApiTags('WhatsApp Inbox')
// Purchase bills land as goods receipts: the Inbox is on with the Goods receipts module (as in the web menu).
@RequiresModule('goods-receipts')
@RequirePermission('shop:read')
@Controller('whatsapp-intake')
export class IntakeController {
  constructor(private readonly inbox: IntakeInboxService) {}

  @Get('documents')
  @ApiOperation({ summary: 'Documents sent on WhatsApp, newest first; `since` returns only those changed since (live feed)' })
  list(@CurrentUser() user: RequestUser, @Query() query: InboxQueryDto) {
    return this.inbox.list(user, query);
  }

  @Get('documents/:id')
  @ApiOperation({ summary: 'One document: what was read, the matches and checks, what applying made, and its history' })
  get(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.inbox.get(user, id);
  }

  @Get('documents/:id/media')
  @ApiOperation({ summary: 'The photo or PDF as it was sent' })
  async media(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Res() res: Response) {
    const { buffer, mime } = await this.inbox.media(user, id);
    res.set({ 'Content-Type': mime, 'Content-Disposition': 'inline', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' });
    res.send(buffer);
  }

  @Patch('documents/:id')
  @ApiOperation({ summary: 'Correct a document (type, values, or the product, supplier, customer or invoice it matches); it is checked again' })
  correct(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: CorrectIntakeDocumentDto) {
    return this.inbox.correct(user, id, dto);
  }

  @RequireStepUp()
  @Post('documents/:id/approve')
  @ApiOperation({ summary: 'Approve and apply a document (refused while it has problems to fix); applying runs in the background' })
  approve(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.inbox.approve(user, id);
  }

  @Post('documents/:id/reject')
  @ApiOperation({ summary: 'Reject a document: nothing is applied' })
  reject(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: RejectIntakeDocumentDto) {
    return this.inbox.reject(user, id, dto.reason);
  }

  @RequirePermission('settings:read')
  @Get('settings')
  @ApiOperation({ summary: 'WhatsApp document settings' })
  settings(@CurrentUser() user: RequestUser) {
    return this.inbox.settings(user);
  }

  @RequirePermission('settings:write')
  @Put('settings')
  @ApiOperation({ summary: 'Turn WhatsApp documents on or off, let customers send receipts, and choose types applied without asking' })
  updateSettings(@CurrentUser() user: RequestUser, @Body() dto: UpdateIntakeSettingsDto) {
    return this.inbox.updateSettings(user, dto);
  }

  @RequirePermission('settings:read')
  @Get('senders')
  @ApiOperation({ summary: 'Numbers mapped to staff or customers' })
  senders(@CurrentUser() user: RequestUser) {
    return this.inbox.listSenders(user);
  }

  @RequirePermission('settings:write')
  @Post('senders')
  @ApiOperation({ summary: 'Map a WhatsApp number to a staff member or a customer' })
  addSender(@CurrentUser() user: RequestUser, @Body() dto: CreateIntakeSenderDto) {
    return this.inbox.addSender(user, dto);
  }

  @RequirePermission('settings:write')
  @Delete('senders/:id')
  @ApiOperation({ summary: 'Remove a mapped number' })
  removeSender(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.inbox.removeSender(user, id);
  }
}
