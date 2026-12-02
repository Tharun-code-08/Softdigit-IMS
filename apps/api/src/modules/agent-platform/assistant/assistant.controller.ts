import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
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
import { AssistantFilesService, type FileReply } from './assistant-files.service';
import { assistantAttachmentMulterOptions, inspectDocument, isSpreadsheet } from './attachment-inspection';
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

export class AssistantFileDto {
  @ApiPropertyOptional({ description: 'What the user wrote with the file, e.g. "these are my suppliers"' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;
}

/** The reply, its signature, and the draft now waiting for the user's decision (shown as a card), if any. */
export type AssistantChatReply = InAppReply & { sig?: string; draft?: DraftCard | null };

/** What the AI made of an attached photo or PDF (AI-3): a chat reply, and the draft it prepared, if any. */
export type AssistantDocumentReply = AssistantChatReply & { kind: 'document' };

/** What the user's note asks when they attach a document with no words. */
const READ_DOCUMENT = 'Read this document. Tell me briefly what it is, and if it is something you can draft, draft it.';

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
    private readonly files: AssistantFilesService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the AI assistant is set up and answering, and whether it can read photos and PDFs' })
  status(): { available: boolean; readsDocuments: boolean } {
    return { available: this.orchestrator.inAppAvailable(), readsDocuments: this.orchestrator.visionAvailable() };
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
  @ApiOperation({ summary: 'Approve a draft the assistant made: re-checks your permission (and, for money on the phone, a step-up pass), then does it once' })
  approve(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers() headers: Record<string, unknown>,
  ): Promise<DraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    // Headers carry the phone's step-up pass, needed to approve a draft that moves money.
    return this.drafts.approve(user, id, headers);
  }

  @Post('drafts/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a draft the assistant made; nothing is created' })
  async cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<DraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const decision = await this.drafts.cancel(user, id);
    // A cancelled file draft gives back its import slot.
    await this.files.releaseAbandoned(user);
    return decision;
  }

  @Post('files')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @UseInterceptors(FileInterceptor('file', assistantAttachmentMulterOptions))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Attach a file. A CSV or Excel file is checked through Data import and comes back as a draft to approve; a photo or PDF ' +
      'is read by the AI, which answers and may draft what it shows. Send an Idempotency-Key header',
  })
  attach(
    @CurrentUser() user: RequestUser,
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: AssistantFileDto,
    @Headers('idempotency-key') idempotencyKey?: string,
  ): Promise<FileReply | AssistantDocumentReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file' });
    const key = (idempotencyKey ?? '').trim();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Send an Idempotency-Key of 8-128 letters, digits, - or _' });
    }
    const note = dto.message ? normalizeUserText(dto.message) : '';
    if (isSpreadsheet(file.originalname ?? '')) return this.files.receive(user, file, note || undefined, key);
    return this.readDocument(user, file, note);
  }

  /** A photo or PDF (AI-3): checked, screened like a chat message, then read by the provider that reads documents. */
  private async readDocument(user: RequestUser, file: Express.Multer.File, note: string): Promise<AssistantDocumentReply> {
    const attachment = inspectDocument(file);
    if (this.guard.inCooldown(user.id)) return { kind: 'document', status: 'blocked', reply: GUARD_COOLDOWN_REPLY };
    const rule = note ? detectInjection(note) : null;
    if (rule) {
      const paused = this.guard.strike(user.id, user.companyId!, rule);
      return { kind: 'document', status: 'blocked', reply: paused ? GUARD_COOLDOWN_REPLY : GUARD_REFUSAL };
    }
    const conversationId = await this.drafts.conversationFor(user);
    const result = await this.orchestrator.respondInApp(user, [], note || READ_DOCUMENT, conversationId, [attachment]);
    if (result.status === 'blocked') this.guard.strike(user.id, user.companyId!, 'model-declined');
    const draft = await this.drafts.pending(user);
    return result.status === 'ok' ? { kind: 'document', ...result, sig: this.guard.sign(user.id, result.reply), draft } : { kind: 'document', ...result, draft };
  }

  @Get('files/:importId')
  @ApiOperation({ summary: 'Where an attached file is: still being checked, a draft to approve, or why not' })
  fileProgress(@CurrentUser() user: RequestUser, @Param('importId', ParseUUIDPipe) importId: string): Promise<FileReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    return this.files.progress(user, importId);
  }
}
