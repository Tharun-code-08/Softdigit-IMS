import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { memoryStorage } from 'multer';
import { AgentTaskStatus, ChatChannel } from '@prisma/client';
import { PrismaService } from '@/prisma/prisma.service';
import type { AiAttachment, AiHistoryTurn } from '../ai/provider/ai-provider.interface';
import { TaskFlowService, TASK_REPLIES } from '../tasks/task-flow.service';
import { AgentTaskService } from '../tasks/agent-task.service';
import { MAX_ASSISTANT_FILES, MAX_ASSISTANT_FILE_BYTES, toAttachments, type IncomingFile } from './assistant-attachments';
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

export type AssistantChatReply = InAppReply & { sig?: string };

/** What happened when the user pressed Approve or Cancel on a draft. */
export type AssistantDecisionReply = { status: 'ok' | 'failure'; reply: string };

/** The message used when the user sends only files. */
const FILES_ONLY_MESSAGE = 'Please look at the attached file(s) and tell me what you can do with them.';

/** Earlier turns sent as a JSON string with a file upload, checked like AssistantTurnDto. */
function parseHistoryField(raw: unknown): AssistantTurnDto[] {
  if (raw === undefined || raw === null || raw === '') return [];
  let value: unknown;
  try {
    value = typeof raw === 'string' ? JSON.parse(raw) : raw;
  } catch {
    throw new BadRequestException('history must be a JSON list of turns');
  }
  if (!Array.isArray(value)) throw new BadRequestException('history must be a JSON list of turns');
  return value.slice(-IN_APP_HISTORY_LIMIT).flatMap((turn: unknown) => {
    if (!turn || typeof turn !== 'object') return [];
    const { role, text, sig } = turn as Record<string, unknown>;
    if ((role !== 'user' && role !== 'assistant') || typeof text !== 'string') return [];
    return [{ role, text: text.slice(0, 4_000), ...(typeof sig === 'string' ? { sig: sig.slice(0, 128) } : {}) }];
  });
}

/**
 * The AI assistant panel in the web app. It answers as the signed-in user: tools are
 * filtered by their permissions and scoped to their company. Changes are only drafted:
 * the user's Approve (POST tasks/:id/approve) carries a draft out.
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
    private readonly prisma: PrismaService,
    private readonly flow: TaskFlowService,
    private readonly tasks: AgentTaskService,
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
    return this.answer(user, dto.message, dto.history ?? [], []);
  }

  @Post('chat/files')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @UseInterceptors(
    FilesInterceptor('files', MAX_ASSISTANT_FILES, {
      storage: memoryStorage(),
      limits: { fileSize: MAX_ASSISTANT_FILE_BYTES, files: MAX_ASSISTANT_FILES },
    }),
  )
  @ApiOperation({ summary: 'Ask the AI assistant with files attached (Excel/CSV sheets, photos, PDFs, text)' })
  async chatWithFiles(
    @CurrentUser() user: RequestUser,
    @UploadedFiles() files: IncomingFile[] | undefined,
    @Body() body: { message?: string; history?: string },
  ): Promise<AssistantChatReply> {
    const message = typeof body?.message === 'string' ? body.message.slice(0, 2_000) : '';
    const attachments = toAttachments(files ?? []);
    if (!message.trim() && attachments.length === 0) throw new BadRequestException('Type a message or attach a file.');
    return this.answer(user, message.trim() ? message : FILES_ONLY_MESSAGE, parseHistoryField(body?.history), attachments);
  }

  @Post('tasks/:id/approve')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Approve a draft the assistant made in this user\'s chat: it is carried out now' })
  async approve(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<AssistantDecisionReply> {
    const task = await this.ownDraft(user, id);
    if (task.status !== AgentTaskStatus.WAITING_APPROVAL) {
      return { status: 'failure', reply: TASK_REPLIES.alreadyDecided(task.taskNumber) };
    }
    const outcome = await this.flow.approveAs(user, task);
    return { status: outcome.ok ? 'ok' : 'failure', reply: outcome.reply };
  }

  @Post('tasks/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a draft the assistant made in this user\'s chat: nothing is changed' })
  async cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<AssistantDecisionReply> {
    const task = await this.ownDraft(user, id);
    const cancelled = await this.tasks.cancel(task.id, 'Cancelled in the app');
    return cancelled
      ? { status: 'ok', reply: TASK_REPLIES.cancelled(task.taskNumber) }
      : { status: 'failure', reply: TASK_REPLIES.alreadyDecided(task.taskNumber) };
  }

  /** A draft from this user's own in-app chat, in their company; anything else is "not found". */
  private async ownDraft(user: RequestUser, id: string) {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const task = await this.prisma.agentTask.findFirst({
      where: {
        id,
        companyId: user.companyId,
        requestedById: user.id,
        conversation: { userChannelLink: { channel: ChatChannel.IN_APP, userId: user.id } },
      },
      include: { steps: { orderBy: { order: 'asc' } } },
    });
    if (!task) throw new NotFoundException('That draft was not found.');
    return task;
  }

  private async answer(
    user: RequestUser,
    rawMessage: string,
    rawHistory: AssistantTurnDto[],
    attachments: AiAttachment[],
  ): Promise<AssistantChatReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const message = normalizeUserText(rawMessage);
    if (!message) throw new ForbiddenException('Ask a question to get an answer.');

    if (this.guard.inCooldown(user.id)) return { status: 'blocked', reply: GUARD_COOLDOWN_REPLY };
    const rule = detectInjection(message);
    if (rule) {
      const paused = this.guard.strike(user.id, user.companyId, rule);
      return { status: 'blocked', reply: paused ? GUARD_COOLDOWN_REPLY : GUARD_REFUSAL };
    }

    const history: AiHistoryTurn[] = this.guard.trustedHistory(user.id, rawHistory);
    const result = await this.orchestrator.respondInApp(user, history, message, attachments);
    if (result.status === 'blocked') this.guard.strike(user.id, user.companyId, 'model-declined');
    // Only real answers are signed: they are the only replies worth sending back as history.
    return result.status === 'ok' ? { ...result, sig: this.guard.sign(user.id, result.reply) } : result;
  }
}
