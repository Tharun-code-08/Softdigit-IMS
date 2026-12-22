import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Max, Min } from 'class-validator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { PlatformAdminGuard } from '../platform/platform-admin.guard';
import { SupportAdminService } from './support-admin.service';
import { CannedRepliesDto, SupportAfterQueryDto, SupportAssignDto, SupportHelpSaveDto, SupportHelpStatusQueryDto, SupportListQueryDto, SupportMessageDto, SupportNoteDto, SupportResolveDto, SupportUpdateDto } from './support-chat.dto';

export class SupportMetricsQueryDto {
  @ApiPropertyOptional({ minimum: 7, maximum: 180 })
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(7)
  @Max(180)
  days?: number;
}

/** The platform admin support inbox. Every change writes a support event and the platform audit trail. */
@ApiTags('platform')
@ApiBearerAuth()
@Controller('platform/support')
@UseGuards(PlatformAdminGuard)
@Throttle({ global: { ttl: 60_000, limit: 300 } })
export class PlatformSupportController {
  constructor(private readonly support: SupportAdminService) {}

  @Get('conversations')
  @ApiOperation({ summary: 'Support conversations in a queue, with filters and cursor paging' })
  list(@CurrentUser() admin: RequestUser, @Query() query: SupportListQueryDto) {
    return this.support.list(admin, query);
  }

  @Get('counts')
  counts(@CurrentUser() admin: RequestUser) {
    return this.support.counts(admin);
  }

  @Get('metrics')
  @ApiOperation({ summary: 'The support operation over the last N days (default 30)' })
  metrics(@CurrentUser() admin: RequestUser, @Query() query: SupportMetricsQueryDto) {
    return this.support.metrics(admin, query.days ?? 30);
  }

  @Get('admins')
  admins() {
    return this.support.admins();
  }

  @Get('canned-replies')
  cannedReplies() {
    return this.support.cannedReplies();
  }

  @Put('canned-replies')
  setCannedReplies(@CurrentUser() admin: RequestUser, @Body() dto: CannedRepliesDto) {
    return this.support.setCannedReplies(admin, dto.replies);
  }

  @Get('conversations/:id')
  detail(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.support.detail(admin, id);
  }

  @Get('teams')
  @ApiOperation({ summary: 'The active support teams (the inbox team filter)' })
  teams() {
    return this.support.teams();
  }

  @Get('help')
  @ApiOperation({ summary: 'The knowledge base: every help article, newest first' })
  helpList(@Query() query: SupportHelpStatusQueryDto) {
    return this.support.helpList(query.status);
  }

  @Get('help/:id')
  @ApiOperation({ summary: 'One help article, with its revision history' })
  helpGet(@Param('id', new ParseUUIDPipe()) id: string) {
    return this.support.helpGet(id);
  }

  @Post('help')
  @HttpCode(201)
  @ApiOperation({ summary: 'Create a help article (the id is derived from the title unless given)' })
  helpCreate(@CurrentUser() admin: RequestUser, @Body() dto: SupportHelpSaveDto) {
    return this.support.helpCreate(admin, dto, dto.slug);
  }

  @Patch('help/:id')
  @ApiOperation({ summary: 'Save a help article (the previous content is kept as a revision)' })
  helpUpdate(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportHelpSaveDto) {
    return this.support.helpUpdate(admin, id, dto);
  }

  @Get('conversations/:id/messages')
  messages(@Param('id', new ParseUUIDPipe()) id: string, @Query() query: SupportAfterQueryDto) {
    return this.support.messagesAfter(id, query.after);
  }

  @Post('conversations/:id/take-over')
  @HttpCode(200)
  takeOver(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.support.takeOver(admin, id);
  }

  @Post('conversations/:id/hand-back')
  @HttpCode(200)
  handBack(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.support.handBack(admin, id);
  }

  @Post('conversations/:id/release')
  @HttpCode(200)
  @ApiOperation({ summary: 'Release a held chat back to the queue (the team answers, not the bot)' })
  release(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.support.release(admin, id);
  }

  @Post('conversations/:id/reply')
  @HttpCode(200)
  reply(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportMessageDto) {
    return this.support.reply(admin, id, dto);
  }

  @Post('conversations/:id/notes')
  @HttpCode(200)
  note(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportNoteDto) {
    return this.support.addNote(admin, id, dto.body);
  }

  @Patch('conversations/:id')
  update(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportUpdateDto) {
    return this.support.update(admin, id, dto);
  }

  @Post('conversations/:id/assign')
  @HttpCode(200)
  assign(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportAssignDto) {
    return this.support.assign(admin, id, dto.assigneeId ?? null, dto.reason);
  }

  @Post('conversations/:id/resolve')
  @HttpCode(200)
  resolve(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportResolveDto) {
    return this.support.resolve(admin, id, dto.resolutionCategory, dto.botWasRight, dto.rootCause);
  }

  @Post('conversations/:id/reopen')
  @HttpCode(200)
  reopen(@CurrentUser() admin: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.support.reopen(admin, id);
  }
}
