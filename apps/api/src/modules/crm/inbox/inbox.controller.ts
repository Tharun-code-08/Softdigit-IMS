import { Body, Controller, Delete, Get, HttpCode, HttpException, HttpStatus, Param, ParseUUIDPipe, Post, Put, Query, Res, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiTags } from '@nestjs/swagger';
import type { Response } from 'express';
import { RequiresModule } from '../../../common/config/requires-module.decorator';
import { CurrentUser } from '../../../common/decorators/current-user.decorator';
import { RequirePermission } from '../../../common/decorators/require-permission.decorator';
import { SaveKey } from '../../../common/decorators/save-key.decorator';
import { MAX_FILE_BYTES } from '../../../common/record-comments/file-rules';
import type { RequestUser } from '../../../common/types/request-user';
import { oneFileUpload } from '../../../common/upload/one-file-upload';
import { CrmFeature, CrmFeatureGuard } from '../setup/crm-feature.guard';
import { ChatLabelsDto, ChatNoteDto, ChatOwnerDto, ChatAiDto, ChatStateDto, HandOverDto, InboxListDto, QuickReplyDto, SendFileDto, SendTemplateDto, SendTextDto, ShareEarlierDto } from './inbox.dto';
import { InboxService } from './inbox.service';

const uuid = new ParseUUIDPipe();
const tooLarge = () => new HttpException({ code: 'FILE_TOO_LARGE', message: 'A file can be up to 15 MB.' }, HttpStatus.BAD_REQUEST);

/** The team inbox (#1092). Every route stands in the table of `test/crm-inbox.e2e-spec.ts`. */
@ApiTags('crm')
@ApiBearerAuth()
@RequiresModule('crm')
@UseGuards(CrmFeatureGuard)
@CrmFeature('inbox')
@Controller('crm/inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @RequirePermission('crm_lead:read')
  @Get()
  list(@CurrentUser() user: RequestUser, @Query() query: InboxListDto) {
    return this.inbox.list(user, query);
  }

  @RequirePermission('crm_lead:read')
  @Get('summary')
  summary(@CurrentUser() user: RequestUser) {
    return this.inbox.summary(user);
  }

  @RequirePermission('crm_lead:read')
  @Get('quick-replies')
  quickReplies(@CurrentUser() user: RequestUser) {
    return this.inbox.quickReplies(user);
  }

  @RequirePermission('crm_lead:manage')
  @Post('quick-replies')
  addQuickReply(@CurrentUser() user: RequestUser, @Body() dto: QuickReplyDto) {
    return this.inbox.addQuickReply(user, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Delete('quick-replies/:id')
  removeQuickReply(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.inbox.removeQuickReply(user, id);
  }

  @RequirePermission('crm_lead:read')
  @Get(':id')
  get(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.inbox.get(user, id);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/messages')
  @HttpCode(200)
  @ApiOperation({ summary: 'A free answer, within 24 hours of their last message' })
  send(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SendTextDto) {
    return this.inbox.send(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/template')
  @HttpCode(200)
  @ApiOperation({ summary: 'An approved message, also after the 24 hours' })
  sendTemplate(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SendTemplateDto) {
    return this.inbox.sendTemplate(user, id, dto);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/files')
  @HttpCode(200)
  @ApiConsumes('multipart/form-data')
  @UseInterceptors(oneFileUpload('file', MAX_FILE_BYTES, tooLarge))
  sendFile(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: SendFileDto, @UploadedFile() file: Express.Multer.File | undefined) {
    return this.inbox.sendFile(user, id, dto, file);
  }

  @RequirePermission('crm_lead:read')
  @Get(':id/messages/:messageId/file')
  async file(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Param('messageId', uuid) messageId: string, @Res() response: Response): Promise<void> {
    const file = await this.inbox.file(user, id, messageId);
    response.set({
      'Content-Type': file.contentType,
      'Content-Disposition': `attachment; filename*=UTF-8''${encodeURIComponent(file.name)}`,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'no-store',
    });
    response.send(file.content);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/notes')
  @HttpCode(200)
  note(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { note }: ChatNoteDto, @SaveKey() key?: string) {
    return this.inbox.note(user, id, note, key);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/owner')
  @HttpCode(200)
  give(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { ownerId }: ChatOwnerDto) {
    return this.inbox.give(user, id, ownerId);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/ai')
  @HttpCode(200)
  ai(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { on }: ChatAiDto) {
    return this.inbox.ai(user, id, on);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/state')
  @HttpCode(200)
  setState(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { state }: ChatStateDto) {
    return this.inbox.setState(user, id, state);
  }

  @RequirePermission('crm_lead:write')
  @Put(':id/labels')
  labels(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { labels }: ChatLabelsDto) {
    return this.inbox.labels(user, id, labels);
  }

  @RequirePermission('crm_lead:manage')
  @Post(':id/handover')
  @HttpCode(200)
  handOver(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() dto: HandOverDto) {
    return this.inbox.handOver(user, id, dto);
  }

  @RequirePermission('crm_lead:manage')
  @Post(':id/share')
  @HttpCode(200)
  share(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string, @Body() { share }: ShareEarlierDto) {
    return this.inbox.shareEarlier(user, id, share);
  }

  @RequirePermission('crm_lead:write')
  @Post(':id/lead')
  @HttpCode(200)
  makeLead(@CurrentUser() user: RequestUser, @Param('id', uuid) id: string) {
    return this.inbox.makeLead(user, id);
  }
}
