import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Logger, NotFoundException, Optional, Param, ParseIntPipe, ParseUUIDPipe, Patch, Post, Query, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Response } from 'express';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsIn, IsNotEmpty, IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { SkipEnvelope } from '@/common/decorators/skip-envelope.decorator';
import { FeatureFlagsService } from '@/common/workflow-engine/ops/feature-flags.service';
import { AssistantChatsService, CHAT_TITLE_LENGTH, type ChatFilter, type ChatPage, type ChatSummary } from './assistant-chats.service';
import { WhatsAppWebMessageService } from './whatsapp-web-message.service';
import { AssistantTurnService, type ChatTurnReply } from './assistant-turn.service';
import { TurnStopService } from './turn-stop.service';

export class ChatListQueryDto {
  @ApiPropertyOptional({ description: 'nextCursor from the previous page' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  cursor?: string;

  @ApiPropertyOptional({ description: 'Search chat titles' })
  @IsOptional()
  @IsString()
  @MaxLength(100)
  q?: string;

  @ApiPropertyOptional({ enum: ['all', 'app', 'whatsapp'], description: 'Which chats: all (default), made here, or held on WhatsApp' })
  @IsOptional()
  @IsIn(['all', 'app', 'whatsapp'])
  source?: ChatFilter;
}

export class ChatDetailQueryDto {
  @ApiPropertyOptional({ description: 'olderCursor of the previous answer: gives the messages older than those' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  before?: string;
}

export class WhatsAppWebMessageDto {
  @ApiProperty({ description: 'What to send into the WhatsApp chat' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  text!: string;
}

export class ChatMessageDto {
  @ApiPropertyOptional({ description: 'The chat to continue; leave out to start a new chat' })
  @IsOptional()
  @IsUUID()
  chatId?: string;

  @ApiProperty({ description: "The app's id for this question (a UUID). Send the same one when retrying it." })
  @IsUUID()
  clientKey!: string;

  @ApiProperty({ example: 'Which products are low on stock?' })
  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  message!: string;

  @ApiPropertyOptional({ description: 'The route the person is on (for example /invoices); only known pages are used, so "these" can point somewhere' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  page?: string;
}

export class StopTurnDto {
  @ApiProperty({ description: 'The clientKey the question was sent with' })
  @IsUUID()
  clientKey!: string;
}

/** `not_running`: it has ended, was never asked, or is not yours. Which of these is not said. */
export type StopTurnReply = { state: 'stopping' | 'not_running' };

export class RenameChatDto {
  @ApiProperty({ maxLength: CHAT_TITLE_LENGTH })
  @IsString()
  @MinLength(1)
  @MaxLength(CHAT_TITLE_LENGTH)
  title!: string;
}

/**
 * The assistant's saved chats (Assistant v2): kept on the server until the user deletes them, so they are there after
 * signing out and on every device. Only the person who had a chat can list, open, rename or delete it, in the company
 * they had it in. History for the model is read from the saved chat, never sent by the app.
 */
@ApiTags('agent-platform/assistant')
@ApiBearerAuth()
@Controller('assistant/chats')
@AuthenticatedOnly("Any signed-in user, for their own chats only; every tool re-checks the user's own permissions and company scope")
export class AssistantChatsController {
  private readonly logger = new Logger(AssistantChatsController.name);

  constructor(
    private readonly chats: AssistantChatsService,
    private readonly turns: AssistantTurnService,
    private readonly flags: FeatureFlagsService,
    private readonly config: ConfigService,
    @Optional() private readonly whatsApp?: WhatsAppWebMessageService,
    @Optional() private readonly stops?: TurnStopService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Your assistant chats, most recent first, a page at a time; q searches titles' })
  list(@CurrentUser() user: RequestUser, @Query() query: ChatListQueryDto): Promise<ChatPage> {
    requireCompany(user);
    return this.chats.list(user, { cursor: query.cursor, q: query.q, source: query.source });
  }

  @Get(':id')
  @ApiOperation({ summary: 'A chat with its newest messages (before: the ones older than a page) and the draft waiting in it, if any' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Query() query?: ChatDetailQueryDto) {
    requireCompany(user);
    return this.chats.get(user, id, { before: query?.before });
  }

  @Get('readings/:number/photos/:index')
  @SkipEnvelope()
  @ApiOperation({ summary: 'A photo the assistant read for you (kept 30 days), shown in the chat history' })
  async photo(
    @CurrentUser() user: RequestUser,
    @Param('number', ParseIntPipe) number: number,
    @Param('index', ParseIntPipe) index: number,
    @Res() res: Response,
  ): Promise<void> {
    requireCompany(user);
    const { buffer, contentType } = await this.chats.photo(user, number, index);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "sandbox; default-src 'none'");
    res.send(buffer);
  }

  @Post(':id/continue')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @ApiOperation({ summary: 'Continue a WhatsApp chat in a new chat here: its latest messages are copied, the WhatsApp chat is unchanged' })
  continueInNewChat(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<{ id: string; title: string }> {
    requireCompany(user);
    return this.chats.continueInNewChat(user, id);
  }

  @Post(':id/whatsapp')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Send a message into your own WhatsApp chat from here: the assistant answers it on your phone (within 24 hours of your last WhatsApp message)' })
  sendToWhatsApp(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: WhatsAppWebMessageDto): Promise<{ sent: true; replyUntil: string }> {
    requireCompany(user);
    if (!this.whatsApp) throw new NotFoundException({ code: 'CHAT_NOT_FOUND', message: 'That WhatsApp chat was not found.' });
    return this.whatsApp.send(user, id, dto.text);
  }

  @Post('messages')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask the assistant in a chat (a new one without chatId) and get the whole reply at once' })
  ask(@CurrentUser() user: RequestUser, @Body() dto: ChatMessageDto): Promise<ChatTurnReply> {
    requireCompany(user);
    return this.turns.ask(user, dto);
  }

  @Post('turns/stop')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({
    summary:
      'Stop a question you asked that is still being answered. It stays in the chat as stopped, without an answer; a draft made by then ' +
      'stays, and what was used counts. Ask again with a new clientKey. Papers are not stopped',
  })
  async stop(@CurrentUser() user: RequestUser, @Body() dto: StopTurnDto): Promise<StopTurnReply> {
    requireCompany(user);
    const turn = await this.chats.turnOf(user, dto.clientKey);
    return { state: turn && this.stops?.stop(turn.id) ? 'stopping' : 'not_running' };
  }

  @Post('stream')
  @HttpCode(200)
  @SkipEnvelope()
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({
    summary:
      'Ask the assistant in a chat and receive the reply as server-sent events: chat, then status / delta / reset as it ' +
      'works, then done (the saved reply, which replaces any text shown) or error. Closing the connection stops the turn; ' +
      'what was shown is saved as a stopped reply. Errors before the stream starts (400, 404, 409) are plain JSON',
  })
  async stream(@CurrentUser() user: RequestUser, @Body() dto: ChatMessageDto, @Res() res: Response): Promise<void> {
    requireCompany(user);
    // Everything that can be refused is refused here, before the stream starts, as a normal JSON error.
    const begun = await this.turns.begin(user, dto);
    const progressive =
      this.config.get<string>('AI_STREAM_MODE') !== 'buffered' && (await this.flags.isEnabled(user.companyId!, 'assistant-streaming'));

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    // no-transform: proxies must not compress or buffer the stream.
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    const send = (event: string, data: unknown) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // A comment line now and then keeps proxies from closing a quiet stream (a long tool call).
    const ping = setInterval(() => {
      if (!res.writableEnded) res.write(': ping\n\n');
    }, 15_000);
    const stop = new AbortController();
    let finished = false;
    // The client went away (Stop, closed tab, lost network) while the turn ran: stop it.
    res.on('close', () => {
      if (!finished) stop.abort();
    });

    try {
      send('chat', { chatId: begun.chat.id, title: begun.chat.title, turnId: begun.turn.turnId, userMessageId: begun.turn.userMessage.id });
      const reply = await this.turns.complete(user, begun, {
        onText: (text) => send('delta', { text }),
        onStatus: (label) => send('status', { label }),
        onReset: () => send('reset', {}),
        signal: stop.signal,
        progressive,
      });
      finished = true;
      send('done', reply);
    } catch (err) {
      finished = true;
      // Never the error's text: it can carry provider or database details.
      this.logger.error(`Streamed assistant turn failed: ${err instanceof Error ? err.name : 'unknown'}`);
      send('error', { message: 'The assistant could not answer. Try again.' });
    } finally {
      clearInterval(ping);
      if (!res.writableEnded) res.end();
    }
  }

  @Patch(':id')
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({ summary: 'Rename a chat' })
  rename(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: RenameChatDto): Promise<ChatSummary> {
    requireCompany(user);
    return this.chats.rename(user, id, dto.title);
  }

  @Delete(':id')
  @HttpCode(204)
  @Throttle({ global: { ttl: 60_000, limit: 30 } })
  @ApiOperation({
    summary:
      'Delete a chat now: its messages go, drafts waiting in it are cancelled, cancelled and failed drafts lose their content. ' +
      'Approved changes and Data import jobs stay. 409 while an approved action in it is still running',
  })
  async remove(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<void> {
    requireCompany(user);
    await this.chats.softDelete(user, id);
  }
}

function requireCompany(user: RequestUser): void {
  if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
}
