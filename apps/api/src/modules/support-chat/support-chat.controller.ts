import { Body, Controller, Get, HttpCode, Param, ParseUUIDPipe, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { SupportAfterQueryDto, SupportFeedbackDto, SupportMessageDto, SupportRatingDto, SupportReadDto } from './support-chat.dto';
import { SupportChatService } from './support-chat.service';

/**
 * The customer's support chat in the web and mobile apps (one backend, one conversation model). Every route acts on the caller's own conversation only (another user,
 * even in the same company, gets 404). Off unless the company has the `support-chat` flag. Internal notes, events and
 * the assignee are never returned here.
 */
@ApiTags('support')
@ApiBearerAuth()
@Controller('support')
@AuthenticatedOnly("Any signed-in user may ask for help; every route reads or changes only the caller's own conversation")
@Throttle({ global: { ttl: 60_000, limit: 120 } })
export class SupportChatController {
  constructor(private readonly chat: SupportChatService) {}

  @Get('availability')
  @ApiOperation({ summary: 'Whether support chat is on for this workspace' })
  async availability(@CurrentUser() user: RequestUser) {
    return { available: await this.chat.enabled(user) };
  }

  @Get('unread')
  @ApiOperation({ summary: 'Whether support chat is on, and unread replies in the current conversation (for the launcher badge)' })
  unread(@CurrentUser() user: RequestUser) {
    return this.chat.unreadSummary(user);
  }

  @Get('conversations/current')
  @ApiOperation({ summary: "The caller's open or recently resolved conversation, with its messages, or null" })
  current(@CurrentUser() user: RequestUser) {
    return this.chat.current(user);
  }

  @Post('messages')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Send a message (starts a conversation if none is open). Retry with the same clientKey.' })
  send(@CurrentUser() user: RequestUser, @Body() dto: SupportMessageDto) {
    return this.chat.send(user, dto);
  }

  @Get('conversations/:id/messages')
  @ApiOperation({ summary: 'Messages after the given one (for polling) and the current status' })
  messages(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Query() query: SupportAfterQueryDto) {
    return this.chat.messagesAfter(user, id, query.after);
  }

  @Post('conversations/:id/read')
  @HttpCode(200)
  @ApiOperation({ summary: 'Mark replies as seen up to a message; shared by the web and mobile apps' })
  read(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportReadDto) {
    return this.chat.markRead(user, id, dto.messageId);
  }

  @Post('conversations/:id/human')
  @HttpCode(200)
  @ApiOperation({ summary: 'Ask for a person' })
  human(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.chat.askForHuman(user, id);
  }

  @Post('conversations/:id/resolve')
  @HttpCode(200)
  resolve(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.chat.resolve(user, id);
  }

  @Post('conversations/:id/reopen')
  @HttpCode(200)
  reopen(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string) {
    return this.chat.reopen(user, id);
  }

  @Post('conversations/:id/rating')
  @HttpCode(200)
  rate(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Body() dto: SupportRatingDto) {
    return this.chat.rate(user, id, dto.rating, dto.comment);
  }

  @Post('conversations/:id/feedback/:messageId')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Was this bot reply helpful? (one rating per reply; a retry replaces it)' })
  helpful(@CurrentUser() user: RequestUser, @Param('id', new ParseUUIDPipe()) id: string, @Param('messageId', new ParseUUIDPipe()) messageId: string, @Body() dto: SupportFeedbackDto) {
    return this.chat.rateHelpful(user, id, messageId, dto.helpful, dto.note);
  }
}
