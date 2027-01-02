import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Headers, HttpCode, Param, ParseUUIDPipe, Patch, Post, Query, UploadedFile, UploadedFiles, UseInterceptors, Optional, ServiceUnavailableException } from '@nestjs/common';
import { ReadingProgressService, type ReadingStage } from '../reading/reading-progress.service';
import { ReadingTurnService, type PhotoLimits } from '../reading/reading-turn.service';
import { FileInterceptor, FilesInterceptor } from '@nestjs/platform-express';
import { AssistantMessageKind, AssistantOutcome } from '@prisma/client';
import { ApiBearerAuth, ApiConsumes, ApiOperation, ApiProperty, ApiPropertyOptional, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import { ArrayMaxSize, ArrayMinSize, IsArray, IsIn, IsInt, IsObject, IsOptional, IsString, IsUUID, MaxLength, Min, MinLength, ValidateNested } from 'class-validator';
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
import { MAX_UPLOAD_PHOTOS, READ_DOCUMENT, assistantAttachmentMulterOptions, assistantPhotosMulterOptions, assistantVoiceMulterOptions, inspectDocument, inspectPhotos, isSpreadsheet } from './attachment-inspection';
import { InAppDraftsService, type DraftCard, type DraftDecision, type ReplacedDraft, type WaitingDraftRef } from './in-app-drafts.service';
import { DocumentAnswersService, documentUpload, type DocumentAnswer } from './document-answers.service';
import { AssistantChatsService, type ChatMessageView, type TurnPlace } from './assistant-chats.service';
import { UserAllowanceService, type AllowanceView } from '../ai/usage/user-allowance.service';
import { AssistantTurnService, savedReply, type ChatTurnReply } from './assistant-turn.service';
import { PaperReadingService } from './paper-reading.service';
import { ClamavScannerService } from '@/common/scanning/clamav-scanner.service';
import { SPOKEN_LANGUAGES, type SpokenLanguage } from '../voice/speech-to-text.service';
import { VoiceQuestionService, type VoiceAnswer } from '../voice/voice-question.service';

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

export class ApproveDraftDto {
  @ApiPropertyOptional({ type: 'object', additionalProperties: true, description: 'Phone app: values for the fields an approve named as missing, by kind of record and then by field' })
  @IsOptional()
  @IsObject()
  fieldValues?: Record<string, unknown>;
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

export class DraftListEditDto {
  @ApiProperty({ description: 'The version of the list you were looking at (its card says); a list changed since is refused' })
  @IsInt()
  @Min(1)
  version!: number;

  @ApiProperty({ description: 'The changes: set a quantity, rate, selling price, unit or name; remove or restore a line; pick another product; confirm a line; the date, remarks or supplier', type: [Object] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  edits!: unknown[];
}

export class AssistantFileDto {
  @ApiPropertyOptional({ description: 'What the user wrote with the file, e.g. "these are my suppliers"' })
  @IsOptional()
  @IsString()
  @MaxLength(500)
  message?: string;

  @ApiPropertyOptional({ description: 'Save this file and its answer in a chat: the app\'s id for the turn (a UUID). Leave out on the phone app.' })
  @IsOptional()
  @IsUUID()
  clientKey?: string;

  @ApiPropertyOptional({ description: 'The saved chat to add it to (with clientKey); leave out to start a new chat' })
  @IsOptional()
  @IsUUID()
  chatId?: string;

  @ApiPropertyOptional({ description: 'The route the person is on (with clientKey), as with a question: a photo taken on an order is then about that order' })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  page?: string;
}

export class AssistantPhotosDto extends AssistantFileDto {
  // A word, not a yes or no: form fields are text, and a text like "false" would be taken for yes.
  @ApiPropertyOptional({ enum: ['true'], description: 'Answer as soon as the photos have arrived, read them afterwards and tell the person when it is done' })
  @IsOptional()
  @IsIn(['true'])
  background?: string;
}

export class VoiceQuestionDto {
  @ApiPropertyOptional({ description: 'The app\'s id for this recording (a UUID): sent again with it, the same words come back and nothing is charged' })
  @IsOptional()
  @IsUUID()
  clientKey?: string;

  @ApiPropertyOptional({ enum: [...SPOKEN_LANGUAGES], description: 'What the person speaks, when they said so; else it is picked out of the three' })
  @IsOptional()
  @IsIn(SPOKEN_LANGUAGES)
  language?: SpokenLanguage;
}

export class FileProgressQueryDto {
  @ApiPropertyOptional({ description: 'The saved chat the file was attached in: its reply is brought up to date' })
  @IsOptional()
  @IsUUID()
  chatId?: string;
}

/** A file attached in a saved chat: the file's own answer plus where it was saved. */
export type ChatFileReply = (FileReply | AssistantDocumentReply | WaitingPaperReply) & Partial<Pick<ChatTurnReply, 'chat' | 'turnId' | 'userMessage' | 'replacedDraft'>> & { message?: ChatMessageView | null };

/** A decision on a draft, and the line it left in the chat that made it (when that is a saved chat). */
export type ChatDraftDecision = DraftDecision & { message?: ChatMessageView | null };

/** The reply, its signature, and the draft now waiting for the user's decision (shown as a card), if any. */
export type AssistantChatReply = InAppReply & { sig?: string; draft?: DraftCard | null };

/** What the AI made of an attached photo or PDF (AI-3): a chat reply, and the draft it prepared, if any. */
export type AssistantDocumentReply = AssistantChatReply & { kind: 'document'; replacedDraft?: ReplacedDraft };

/** A paper sent with `background` that is not read yet: the chat has its answer later. */
export type WaitingPaperReply = { kind: 'document'; status: 'pending'; reply: ''; draft: null };

/** The answer to a paper in a saved chat, from its turn. */
const paperReply = (turn: ChatTurnReply): ChatFileReply => ({
  kind: 'document',
  status: turn.status,
  ...(turn.reason ? { reason: turn.reason } : {}),
  reply: turn.message?.text ?? '',
  draft: turn.draft,
  chat: turn.chat,
  turnId: turn.turnId,
  userMessage: turn.userMessage,
  message: turn.message,
});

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
    private readonly chats: AssistantChatsService,
    private readonly turns: AssistantTurnService,
    private readonly allowance: UserAllowanceService,
    private readonly scanner: ClamavScannerService,
    @Optional() private readonly progress?: ReadingProgressService,
    @Optional() private readonly answers?: DocumentAnswersService,
    @Optional() private readonly reading?: ReadingTurnService,
    @Optional() private readonly papers?: PaperReadingService,
    @Optional() private readonly voice?: VoiceQuestionService,
  ) {}

  @Get('status')
  @ApiOperation({ summary: 'Whether the AI assistant is set up and answering, whether it can read photos and PDFs, and how many pages of a paper it takes, how large and whether as a PDF, and whether a question can be spoken' })
  async status(
    @CurrentUser() user: RequestUser,
    @Headers() headers: Record<string, string | string[] | undefined> = {},
  ): Promise<{ available: boolean; readsDocuments: boolean; switchedOff: boolean; photos?: PhotoLimits; hearsVoice?: boolean }> {
    const switchedOff = user.companyId ? await this.orchestrator.switchedOff(user.companyId) : false;
    const photos = this.reading?.photoLimits();
    const available = !switchedOff && this.orchestrator.inAppAvailable();
    return {
      available,
      readsDocuments: !switchedOff && this.orchestrator.visionAvailable(),
      switchedOff,
      ...(photos ? { photos } : {}),
      ...(this.voice ? { hearsVoice: available && (await this.voice.open(headers)) } : {}),
    };
  }

  @Get('usage')
  @ApiOperation({
    summary:
      "How much of your own monthly AI allowance is used, as a whole percent, and when it starts again (the 1st, India time). " +
      'Covers every channel and company; no money amounts are sent',
  })
  usage(@CurrentUser() user: RequestUser): Promise<AllowanceView> {
    return this.allowance.view(user.id);
  }

  @Post('chat')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Ask the AI assistant a question about your business or the app' })
  async chat(@CurrentUser() user: RequestUser, @Body() dto: AssistantChatDto): Promise<AssistantChatReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const message = normalizeUserText(dto.message);
    if (!message) throw new ForbiddenException('Ask a question to get an answer.');

    if (await this.guard.inCooldown(user.id)) return { status: 'blocked', reply: GUARD_COOLDOWN_REPLY };
    const rule = detectInjection(message);
    if (rule) {
      const paused = await this.guard.strike(user.id, user.companyId, rule);
      return { status: 'blocked', reply: paused ? GUARD_COOLDOWN_REPLY : GUARD_REFUSAL };
    }

    const history = this.guard.trustedHistory(user.id, dto.history ?? []);
    // AI-1: the user's in-app conversation, so write tools can draft (approved on a card, never by text).
    const conversationId = await this.drafts.conversationFor(user);
    const result = await this.orchestrator.respondInApp(user, history, message, conversationId);
    if (result.status === 'blocked') await this.guard.strike(user.id, user.companyId, 'model-declined');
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
  async approve(
    @CurrentUser() user: RequestUser,
    @Param('id', ParseUUIDPipe) id: string,
    @Headers() headers: Record<string, unknown>,
    @Body() body?: ApproveDraftDto,
  ): Promise<ChatDraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const task = await this.drafts.ownTask(user, id);
    // Headers carry the phone's step-up pass, needed to approve a draft that moves money.
    const decision = body?.fieldValues ? await this.drafts.approve(user, id, headers, body.fieldValues) : await this.drafts.approve(user, id, headers);
    // Nothing was decided: the draft still waits, and the chat gets no line for it.
    if (decision.missingFields) return decision;
    const message = await this.chats.recordDecision(task.conversationId, decision.reply, decision.record);
    // The phone app's conversation is not a saved chat: its answer stays exactly as before.
    return message ? { ...decision, message } : decision;
  }

  @Patch('drafts/:id/list')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 120 } })
  @ApiOperation({ summary: 'Change the lines of a draft made from a photo (no AI call). Send the version you were looking at' })
  async editList(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Body() dto: DraftListEditDto): Promise<{ draft: DraftCard }> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    return { draft: await this.drafts.editList(user, id, dto.version, dto.edits) };
  }

  @Post('drafts/:id/retry')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @ApiOperation({ summary: 'Carry on a draft that stopped partway: what was done stays done, the rest runs again, once' })
  async retry(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string, @Headers() headers: Record<string, unknown>): Promise<ChatDraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const task = await this.drafts.ownTask(user, id);
    // Headers carry the phone's step-up pass, asked for again where approving the draft asked for it.
    const decision = await this.drafts.retry(user, id, headers);
    const message = await this.chats.recordDecision(task.conversationId, decision.reply, decision.record);
    return message ? { ...decision, message } : decision;
  }

  @Post('drafts/:id/cancel')
  @HttpCode(200)
  @ApiOperation({ summary: 'Cancel a draft the assistant made; nothing is created' })
  async cancel(@CurrentUser() user: RequestUser, @Param('id', ParseUUIDPipe) id: string): Promise<ChatDraftDecision> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    const task = await this.drafts.ownTask(user, id);
    const decision = await this.drafts.cancel(user, id);
    // A cancelled file draft gives back its import slot.
    await this.files.releaseAbandoned(user);
    const message = decision.status === 'CANCELLED' ? await this.chats.recordDecision(task.conversationId, decision.reply) : null;
    return message ? { ...decision, message } : decision;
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
  ): Promise<FileReply | AssistantDocumentReply | ChatFileReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    if (!file) throw new BadRequestException({ code: 'FILE_REQUIRED', message: 'Attach a file' });
    const key = (idempotencyKey ?? '').trim();
    if (!/^[A-Za-z0-9_-]{8,128}$/.test(key)) {
      throw new BadRequestException({ code: 'IDEMPOTENCY_KEY_REQUIRED', message: 'Send an Idempotency-Key of 8-128 letters, digits, - or _' });
    }
    const note = dto.message ? normalizeUserText(dto.message) : '';
    return this.legalAttachment(user, file, note, key, dto);
  }

  /** Scanned, then answered: a spreadsheet goes to Data import, a photo or PDF is read. */
  private async legalAttachment(user: RequestUser, file: Express.Multer.File, note: string, key: string, dto: AssistantFileDto): Promise<FileReply | AssistantDocumentReply | ChatFileReply> {
    await this.scanner.scan(file.buffer, `Assistant file ${file.originalname ?? ''}`);
    if (dto.clientKey) return this.attachInChat(user, file, note, key, { clientKey: dto.clientKey, chatId: dto.chatId, page: dto.page });
    if (isSpreadsheet(file.originalname ?? '')) return this.withReplaced(user, await this.files.receive(user, file, note || undefined, key));
    return this.readDocument(user, file, note, key);
  }

  @Get('photos/progress/:clientKey')
  @Throttle({ global: { ttl: 60_000, limit: 120 } })
  @ApiOperation({
    summary:
      'How far the message sent under this clientKey has got (photos: reading, matching lines…; a question: working; with what it looks at in words; null when not known), and where it stands: its turn, ' +
      'its chat and how it ended so far (pending, complete, blocked, failed, stopped). No turn: the message was never saved, so it can be sent',
  })
  async photoProgress(@CurrentUser() user: RequestUser, @Param('clientKey', ParseUUIDPipe) clientKey: string): Promise<{ stage: ReadingStage | null; turn: TurnPlace | null }> {
    if (!user.companyId) return { stage: null, turn: null };
    const turn = await this.chats.turnOf(user, clientKey);
    return { stage: turn && this.progress ? await this.progress.get(turn.id) : null, turn };
  }

  @Post('photos')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 10 } })
  @UseInterceptors(FilesInterceptor('files', MAX_UPLOAD_PHOTOS, assistantPhotosMulterOptions))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'Attach photos or a PDF of one paper (a note, an order or product list, a bill; several photos are its pages). The AI reads ' +
      'them together, answers in the chat, and may draft what they show. Send the clientKey that names this turn. With background=true ' +
      'the answer is "pending" once the photos have arrived; they are read afterwards, and the person gets a notification',
  })
  async photos(@CurrentUser() user: RequestUser, @UploadedFiles() files: Express.Multer.File[] | undefined, @Body() dto: AssistantPhotosDto): Promise<ChatFileReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    if (!dto.clientKey) throw new BadRequestException({ code: 'CLIENT_KEY_REQUIRED', message: 'Send a clientKey that names this message' });
    // Refused here, and not as an answer in the chat: nothing is scanned, saved or paid for.
    const most = this.reading?.photoLimits().pages ?? MAX_UPLOAD_PHOTOS;
    if (files && files.length > most) throw new BadRequestException({ code: 'TOO_MANY_PAGES', message: `Send up to ${most} ${most === 1 ? 'photo' : 'photos'} at a time.` });
    await this.scanner.scanMany((files ?? []).map((f) => f.buffer), 'Assistant photos');
    const attachments = inspectPhotos(files ?? []);
    const note = dto.message ? normalizeUserText(dto.message) : '';
    const names = attachments.map((a) => displayName(a.name));
    const fileName = names.length === 1 ? names[0]! : `${names.length} photos`;
    const paper = { chatId: dto.chatId, clientKey: dto.clientKey, note, fileName, attachments, prompt: note || READ_DOCUMENT, page: dto.page };
    if (!dto.background || !this.papers) return paperReply(await this.turns.askAboutDocument(user, paper));
    const sent = await this.papers.send(user, paper);
    if (!sent.pending) return paperReply(sent.reply);
    return { kind: 'document', status: 'pending', reply: '', chat: sent.chat, turnId: sent.turnId, userMessage: sent.userMessage, message: null, draft: null };
  }

  @Post('voice')
  @HttpCode(200)
  @Throttle({ global: { ttl: 60_000, limit: 20 } })
  @UseInterceptors(FileInterceptor('audio', assistantVoiceMulterOptions))
  @ApiConsumes('multipart/form-data')
  @ApiOperation({
    summary:
      'A short question as sound (a WAV file with 16-bit PCM), answered with its words for the person to check and send. Nothing is asked ' +
      'or approved with them here. Charged to your own AI allowance. 503 while speaking is switched off',
  })
  async hear(
    @CurrentUser() user: RequestUser,
    @UploadedFile() audio: Express.Multer.File | undefined,
    @Body() dto: VoiceQuestionDto,
    @Headers() headers: Record<string, string | string[] | undefined>,
  ): Promise<VoiceAnswer> {
    const { companyId } = user;
    if (!companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    if (!this.voice) throw new ServiceUnavailableException({ code: 'VOICE_UNAVAILABLE', message: 'Speaking is not available right now. Type your question.' });
    return this.voice.hear({ ...user, companyId }, { audio: audio?.buffer, clientKey: dto.clientKey, language: dto.language }, headers);
  }

  /** A photo or PDF (AI-3): checked, screened like a chat message, then read by the provider that reads documents. */
  private async readDocument(user: RequestUser, file: Express.Multer.File, note: string, key: string): Promise<AssistantDocumentReply> {
    const attachment = inspectDocument(file);
    if (await this.guard.inCooldown(user.id)) return { kind: 'document', status: 'blocked', reply: GUARD_COOLDOWN_REPLY };
    const rule = note ? detectInjection(note) : null;
    if (rule) {
      const paused = await this.guard.strike(user.id, user.companyId!, rule);
      return { kind: 'document', status: 'blocked', reply: paused ? GUARD_COOLDOWN_REPLY : GUARD_REFUSAL };
    }
    // A resend of the same file and note under the same key is the same paper: read once, answered once.
    const upload = documentUpload(user, key, file.buffer, note);
    const answer = (await this.answers?.find(upload)) ?? (await this.firstAnswer(user, upload, note, attachment));
    const draft = await this.drafts.pending(user);
    return answer.status === 'ok' ? { kind: 'document', ...answer, sig: this.guard.sign(user.id, answer.reply), draft } : { kind: 'document', ...answer, draft };
  }

  private async firstAnswer(user: RequestUser, upload: ReturnType<typeof documentUpload>, note: string, attachment: ReturnType<typeof inspectDocument>): Promise<DocumentAnswer> {
    const conversationId = await this.drafts.conversationFor(user);
    const before = await this.waitingDraft(user);
    const result = await this.orchestrator.respondInApp(user, [], note || READ_DOCUMENT, conversationId, [attachment], { caption: note, turnId: upload.turnId });
    if (result.status === 'blocked') await this.guard.strike(user.id, user.companyId!, 'model-declined');
    const replaced = await this.replacedSince(before);
    const answer: DocumentAnswer = { ...result, reply: savedReply(result.reply, replaced), ...(replaced ? { replacedDraft: replaced } : {}) };
    // Only an answer is kept: a turn that failed, or is still running, is asked again by a resend.
    if (answer.status === 'ok') await this.answers?.keep(user, upload, answer);
    return answer;
  }

  /** The draft waiting before a paper is read. Not knowing it must not stop the answer. */
  private async waitingDraft(user: RequestUser): Promise<WaitingDraftRef | null> {
    try {
      return await this.drafts.waiting(user);
    } catch {
      return null;
    }
  }

  private async replacedSince(before: WaitingDraftRef | null): Promise<ReplacedDraft | null> {
    if (!before) return null;
    try {
      return await this.drafts.replacedSince(before);
    } catch {
      return null;
    }
  }

  /** A spreadsheet's answer, saying which waiting draft its new card dropped (in the phone app, in words too). */
  private async withReplaced(user: RequestUser, reply: FileReply): Promise<FileReply & { replacedDraft?: ReplacedDraft }> {
    if (reply.status !== 'draft' || !reply.draft) return reply;
    let replaced: ReplacedDraft | null = null;
    try {
      replaced = await this.drafts.replacedBy(user, reply.draft.taskNumber);
    } catch {
      // The card stands without the note.
    }
    return replaced ? { ...reply, reply: savedReply(reply.reply, replaced), replacedDraft: replaced } : reply;
  }

  /** A file attached in a saved chat: the user's turn (by file name) and the answer are kept in the chat. */
  private async attachInChat(
    user: RequestUser,
    file: Express.Multer.File,
    note: string,
    idempotencyKey: string,
    { clientKey, chatId, page }: { clientKey: string; chatId?: string; page?: string },
  ): Promise<ChatFileReply> {
    const fileName = displayName(file.originalname);
    if (!isSpreadsheet(file.originalname ?? '')) {
      const attachment = inspectDocument(file);
      return paperReply(await this.turns.askAboutDocument(user, { chatId, clientKey, note, fileName, attachments: [attachment], prompt: note || READ_DOCUMENT, page }));
    }
    const turn = await this.chats.beginTurn(user, { chatId, clientKey, text: note || `Attached ${fileName}`, kind: AssistantMessageKind.ATTACHMENT, title: note || fileName });
    if (turn.state === 'in_progress') {
      throw new ConflictException({ code: 'TURN_IN_PROGRESS', message: 'That file is still being checked.', chatId: turn.chat.id });
    }
    const chat = { id: turn.chat.id, title: turn.chat.title };
    // Data import keys the upload: a retry carries on with the same import.
    const reply = await this.withReplaced(user, await this.files.receive(user, file, note || undefined, idempotencyKey, chat.id));
    if (turn.state === 'done') return { ...reply, chat, turnId: turn.turnId, userMessage: turn.userMessage, message: turn.reply };
    const message = await this.chats.finishTurn(user, {
      chatId: chat.id,
      turnId: turn.turnId,
      text: reply.reply,
      outcome: AssistantOutcome.COMPLETE,
      ...(reply.importId ? { payload: { importId: reply.importId } } : {}),
    });
    return { ...reply, chat, turnId: turn.turnId, userMessage: { ...turn.userMessage, outcome: 'complete' }, message };
  }

  @Get('files/:importId')
  @ApiOperation({ summary: 'Where an attached file is: still being checked, a draft to approve, or why not' })
  async fileProgress(
    @CurrentUser() user: RequestUser,
    @Param('importId', ParseUUIDPipe) importId: string,
    @Query() query: FileProgressQueryDto,
  ): Promise<FileReply> {
    if (!user.companyId) throw new ForbiddenException('Join or create a company to use the assistant.');
    if (!query.chatId) return this.withReplaced(user, await this.files.progress(user, importId));
    const chat = await this.chats.ownChat(user, query.chatId);
    const reply = await this.withReplaced(user, await this.files.progress(user, importId, chat.id));
    // The chat's "Checking…" line becomes the outcome once the check is done; the same text each time it is asked.
    if (reply.status !== 'checking') {
      const turnId = await this.chats.turnForImport(chat.id, importId);
      if (turnId) await this.chats.updateReply(chat.id, turnId, reply.reply);
    }
    return reply;
  }
}

/** A file's name as shown in a chat: no folders, one line, at most 120 characters. */
function displayName(name: string | undefined): string {
  const base = (name ?? 'file').split(/[\\/]/).pop() ?? 'file';
  return normalizeUserText(base).replace(/\s+/g, ' ').slice(0, 120) || 'file';
}
