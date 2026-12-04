import { Body, Controller, Delete, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsOptional, IsString, IsUUID, MaxLength, MinLength } from 'class-validator';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { AssistantChatsService, CHAT_TITLE_LENGTH, type ChatPage, type ChatSummary } from './assistant-chats.service';
import { AssistantTurnService, type ChatTurnReply } from './assistant-turn.service';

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
}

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
  constructor(
    private readonly chats: AssistantChatsService,
    private readonly turns: AssistantTurnService,
  ) {}

  @Get()
  @ApiOperation({ summary: 'Your assistant chats, most recent first, a page at a time; q searches titles' })
  list(@CurrentUser() user: RequestUser, @Query() query: ChatListQueryDto): Promise<ChatPage> {
    requireCompany(user);
    return this.chats.list(user, { cursor: query.cursor, q: query.q });
  }

  @Get(':id')
  @ApiOperation({ summary: 'A chat with its messages and the draft waiting in it, if any' })
  get(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string) {
    requireCompany(user);
    return this.chats.get(user, id);
  }

  @Post('messages')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask the assistant in a chat (a new one without chatId) and get the whole reply at once' })
  ask(@CurrentUser() user: RequestUser, @Body() dto: ChatMessageDto): Promise<ChatTurnReply> {
    requireCompany(user);
    return this.turns.ask(user, dto);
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
