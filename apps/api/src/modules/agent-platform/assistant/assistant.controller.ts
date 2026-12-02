import { Body, Controller, ForbiddenException, Get, HttpCode, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsIn, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';
import { AuthenticatedOnly } from '@/common/decorators/authenticated-only.decorator';
import { CurrentUser } from '@/common/decorators/current-user.decorator';
import type { RequestUser } from '@/common/types/request-user';
import { AiOrchestratorService, IN_APP_HISTORY_LIMIT, type InAppReply } from '../ai/ai-orchestrator.service';
import {
  AssistantGuardService,
  GUARD_COOLDOWN_REPLY,
  GUARD_REFUSAL,
  detectInjection,
  normalizeUserText,
} from './assistant-guard';
import { InAppDraftsService, type DraftCard, type DraftDecision } from './in-app-drafts.service';

export class AssistantTurnDto {
  @ApiProperty({ enum: ['user', 'assistant'] })
  @IsIn(['user', 'assistant'])
  role!: 'user' | 'assistant';

  @ApiProperty()
  @IsString()
  @MaxLength(4_000)
  text!: string;

  @ApiPropertyOptional({ description: 'Signature the API returned with this reply (assistant turns only)' })
  @IsOptional()
  @IsString()
  @MaxLength(128)
  sig?: string;
}

export class AssistantChatDto {
  @ApiProperty({ description: 'What the user asked', example: 'Which products are low on stock?' })
  @IsString()
  @MinLength(1)
  @MaxLength(2_000)
  message!: string;

  @ApiPropertyOptional({ type: [AssistantTurnDto], description: `Earlier turns of this chat, oldest first (at most ${IN_APP_HISTORY_LIMIT})` })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(IN_APP_HISTORY_LIMIT)
  @ValidateNested({ each: true })
  @Type(() => AssistantTurnDto)
  history?: AssistantTurnDto[];
}

/** The reply, its signature, and the draft now waiting for the user's decision (shown as a card), if any. */
export type AssistantChatReply = InAppReply & { sig?: string; draft?: DraftCard | null };

/**
 * The AI assistant panel in the web app. It answers as the signed-in user: tools are
 * filtered by their permissions and scoped to their company. It reads data, and drafts changes that the
 * user approves on a card (AI-1): nothing changes until they tap Approve.
 * Guardrails (assistant-guard.ts) screen the message and the history before the model
 * sees them; replies come back signed so the panel cannot pass off its own text as one.
 */
@ApiTags('agent-platform/assistant')
@ApiBearerAuth()
@Controller('assistant')
@AuthenticatedOnly('Any signed-in user may ask; every tool re-checks the user\'s own permissions and company scope')
export class AssistantController {
  constructor(
    private readonly orchestrator: AiOrchestratorService,
    private readonly guard: AssistantGuardService,
    private readonly drafts: InAppDraftsService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the AI assistant is set up and answering' })
  status(): { available: boolean } {
    return { available: this.orchestrator.inAppAvailable() };
  }

  @Post('chat')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask the AI assistant a question about your business or the app' })
  async chat(@CurrentUser() user: RequestUser, @Body() dto: AssistantChatDto): Promise<AssistantChatReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const message = normalizeUserText(dto.message);
    if (!message) throw new ForbiddenException('Ask a question to get an answer.');

    if (this.guard.inCooldown(user.id)) return { status: 'blocked', reply: GUARD_COOLDOWN_REPLY };
    const rule = detectInjection(message);
    if (rule) {
      const paused = this.guard.strike(user.id, user.companyId, rule);
      return { status: 'blocked', reply: paused ? GUARD_COOLDOWN_REPLY : GUARD_REFUSAL };
    }

    const history = this.guard.trustedHistory(user.id, dto.history ?? []);
    // AI-1: the user's in-app conversation, so write tools can draft (approved on a card, never by text).
    const conversationId = await this.drafts.conversationFor(user);
    const result = await this.orchestrator.respondInApp(user, history, message, conversationId);
    if (result.status === 'blocked') this.guard.strike(user.id, user.companyId, 'model-declined');
    const draft = await this.drafts.pending(user);
    // Only real answers are signed: they are the only replies worth sending back as history.
    return result.status === 'ok' ? { ...result, sig: this.guard.sign(user.id, result.reply), draft } : { ...result, draft };
  }

  @Get('draft')
  @ApiOperation({ summary: 'The draft waiting for your decision in the assistant, if any' })
  async draft(@CurrentUser() user: RequestUser): Promise<{ draft: DraftCard | null }> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    return { draft: await this.drafts.pending(user) };
  }

  @Post('drafts/:id/approve')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Approve a draft the assistant made: re-checks your permission, then does it once' })
  approve(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<DraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    return this.drafts.approve(user, id);
  }

  @Post('drafts/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a draft the assistant made; nothing is created' })
  cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<DraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    return this.drafts.cancel(user, id);
  }
}
