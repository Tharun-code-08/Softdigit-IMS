import {
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Logger,
  Optional,
  Post,
  Query,
  RawBodyRequest,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ModuleRef } from '@nestjs/core';
import { ApiOperation, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '@/common/decorators/public.decorator';
import { SystemAccess } from '../../../../common/decorators/system-access.decorator';
import { SkipEnvelope } from '@/common/decorators/skip-envelope.decorator';
import { ConversationService } from '../../conversation/conversation.service';
import { WhatsAppInboundService, type WorkspaceNumberChange, type MetaInboundEvent, type MetaStatusEvent } from '../../../whatsapp-business/whatsapp-inbound.service';
import { verifyMetaSignature } from './whatsapp-signature.util';
// The engine's module imports this one, so the service is looked up at run time rather than injected.
import { IntakeService } from '../../../whatsapp-intake/intake.service';
import { WaCaptureService, type CapturedChange } from '../../../crm/inbox/wa-capture.service';
import { VoiceNoteService } from '../../voice/voice-note.service';

type MetaWebhookMessage = {
  id?: string;
  from?: string;
  timestamp?: string;
  type?: string;
  text?: { body?: string };
  /** Quick-reply button tap. */
  interactive?: {
    type?: string;
    button_reply?: { id?: string; title?: string };
    /** A row picked from a list message (the WhatsApp document engine's "What is this?"). */
    list_reply?: { id?: string; title?: string };
    /** A finished WhatsApp form (Flow): its answer is the JSON string in `response_json`. */
    nfm_reply?: { name?: string; body?: string; response_json?: string };
  };
  /** A photo (AI-5). */
  image?: { id?: string; mime_type?: string; caption?: string };
  /** A file: spreadsheet, PDF, … (AI-5). */
  document?: { id?: string; mime_type?: string; filename?: string; caption?: string };
  /** A voice note or an audio file. */
  audio?: { id?: string; mime_type?: string; voice?: boolean };
};

type MetaWebhookPayload = {
  object?: string;
  entry?: Array<{
    changes?: Array<{
      field?: string;
      value?: { metadata?: { phone_number_id?: string }; messages?: MetaWebhookMessage[]; statuses?: unknown[] };
    }>;
  }>;
};

/**
 * Whether an event was received on the platform's own number. An event without the receiving
 * number (older test payloads) counts as the platform's; with no platform number configured,
 * only such events do.
 */
export function isPlatformNumber(receivingNumberId: string | undefined, platformNumberId: string): boolean {
  if (!receivingNumberId) return true;
  return Boolean(platformNumberId) && receivingNumberId === platformNumberId;
}

/** Types that are non-text but deserve a friendly acknowledgment. */
const MEDIA_TYPES = new Set(['audio', 'image', 'video', 'document', 'sticker', 'location', 'contacts']);

@ApiTags('Agent Platform')
@Controller('agent-platform/whatsapp')
export class WhatsAppWebhookController {
  private readonly logger = new Logger(WhatsAppWebhookController.name);

  constructor(
    private readonly config: ConfigService,
    private readonly conversations: ConversationService,
    @Optional() private readonly workspaceNumbers?: WhatsAppInboundService,
    @Optional() private readonly moduleRef?: ModuleRef,
    @Optional() private readonly voiceNotes?: VoiceNoteService,
  ) {}

  private intakeService: IntakeService | null | undefined;

  /** The WhatsApp document engine, when it is part of this app (resolved once, lazily). */
  private intake(): IntakeService | null {
    if (this.intakeService !== undefined) return this.intakeService;
    try {
      this.intakeService = this.moduleRef?.get(IntakeService, { strict: false }) ?? null;
    } catch {
      this.intakeService = null;
    }
    return this.intakeService;
  }

  /** The CRM inbox, when it is part of this app (looked up like the document engine). */
  private inbox(): WaCaptureService | null {
    try {
      return this.moduleRef?.get(WaCaptureService, { strict: false }) ?? null;
    } catch {
      return null;
    }
  }

  /**
   * Saves what arrived on the own number of companies with a CRM inbox, before anything else is done with it. A
   * failure is not swallowed: Meta then sends the whole delivery again, and nothing has happened yet.
   */
  private async keepForInbox(payload: MetaWebhookPayload, platformNumberId: string): Promise<Map<string, string>> {
    const inbox = this.inbox();
    const companies = new Map<string, string>();
    if (!inbox) return companies;
    for (const change of (payload.entry ?? []).flatMap((entry) => entry.changes ?? [])) {
      const numberId = change.value?.metadata?.phone_number_id;
      if (!numberId || isPlatformNumber(numberId, platformNumberId)) continue;
      const companyId = await inbox.save(numberId, change.value as CapturedChange);
      if (companyId) companies.set(companyId, numberId);
    }
    return companies;
  }

  /** True when the document engine took the message (it then answers it; nothing else should). */
  private async claimedByIntake(channelKey: string, companyId: string | null, message: MetaWebhookMessage): Promise<boolean> {
    const engine = this.intake();
    if (!engine) return false;
    try {
      return await engine.claim(channelKey, companyId, message);
    } catch (err) {
      this.logger.error(`WhatsApp documents: could not take message ${message.id ?? '<no id>'}: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  /** Meta subscription handshake: echo hub.challenge as plain text. */
  @Public()
  @SkipEnvelope()
  @Get('webhook')
  @ApiOperation({ summary: 'Meta webhook verify challenge' })
  verify(
    @Query('hub.mode') mode?: string,
    @Query('hub.verify_token') token?: string,
    @Query('hub.challenge') challenge?: string,
  ): string {
    const expected = this.config.get<string>('WHATSAPP_WEBHOOK_VERIFY_TOKEN')?.trim();
    if (mode === 'subscribe' && expected && token === expected) {
      return challenge ?? '';
    }
    throw new ForbiddenException('Webhook verification failed');
  }

  /** Inbound events. Signature is verified on the raw body before parsing. */
  @Public()
  @SystemAccess('WhatsApp webhook: routes each inbound message to its company by the receiving number')
  @Post('webhook')
  @HttpCode(200)
  // Meta sends from few addresses, many messages at busy hours, each signed: the usual limit a caller would lose some.
  @Throttle({ global: { limit: 3000, ttl: 60_000 } })
  @ApiOperation({ summary: 'Meta webhook receiver (signed)' })
  async receive(
    @Req() req: RawBodyRequest<Request>,
    @Headers('x-hub-signature-256') signature?: string,
  ): Promise<{ received: boolean }> {
    const appSecret = this.config.get<string>('WHATSAPP_APP_SECRET')?.trim() ?? '';
    if (!req.rawBody || !verifyMetaSignature(req.rawBody, signature, appSecret)) {
      throw new UnauthorizedException('Invalid webhook signature');
    }

    const payload = req.body as MetaWebhookPayload;
    const platformNumberId = this.config.get<string>('WHATSAPP_PHONE_NUMBER_ID')?.trim() ?? '';
    const inboxes = await this.keepForInbox(payload, platformNumberId);
    // Ids the document engine took: they are part of the chat, and no enquiry.
    const taken = new Set<string>();
    for (const entry of payload.entry ?? []) {
      for (const change of entry.changes ?? []) {
        // Workspaces' own numbers (connected for customer documents) report to this same webhook.
        // Their customers' messages are not for the assistant, which answers only on the platform
        // number: they carry delivery reports and STOP/START replies for the documents sent.
        if (!isPlatformNumber(change.value?.metadata?.phone_number_id, platformNumberId)) {
          const value = change.value;
          if (!value) continue;
          // Documents sent to the shop's own number go to the document engine; the rest (STOP/START, reports) as before.
          const numberId = value.metadata?.phone_number_id ?? '';
          let rest = value.messages;
          if (this.intake() && numberId && value.messages?.length) {
            const companyId = (await this.workspaceNumbers?.workspaceOf(numberId)) ?? null;
            rest = [];
            for (const message of value.messages) {
              if (!(companyId && (await this.claimedByIntake(numberId, companyId, message)))) rest.push(message);
              else if (message.id) taken.add(message.id);
            }
          }
          await this.workspaceNumbers?.handleChange((rest === value.messages ? value : { ...value, messages: rest }) as WorkspaceNumberChange);
          continue;
        }
        // Documents also go from the platform number: its delivery reports tick those sends.
        if (change.value?.statuses?.length) {
          await this.workspaceNumbers?.recordPlatformStatuses(change.value.statuses as MetaStatusEvent[]);
        }
        for (const message of change.value?.messages ?? []) {
          if (!message.from) continue;
          // A customer's STOP or START about documents is not for the assistant.
          if (await this.workspaceNumbers?.claimPlatformConsent(message as MetaInboundEvent)) continue;

          const ts = message.timestamp
            ? new Date(Number(message.timestamp) * 1000)
            : undefined;

          try {
            // Bill, receipt and card photos (and the engine's own list and buttons) when the sender's workspace uses it.
            if (await this.claimedByIntake('platform', null, message)) continue;
            if (message.type === 'text' && message.text?.body) {
              // Plain text message.
              await this.conversations.handleInboundText({
                waMessageId: message.id ?? '',
                from: message.from,
                text: message.text.body,
                timestamp: ts,
              });
            } else if (
              message.type === 'interactive' &&
              (message.interactive?.type === 'button_reply' || message.interactive?.type === 'list_reply')
            ) {
              // Button tap or a row picked from a list: use the machine-readable ID as inbound text so the
              // conversation layer can translate it to a natural-language query, open a menu or a document,
              // or route it to the approval flow (id="approve"/"cancel").
              const buttonId = (message.interactive.type === 'list_reply' ? message.interactive.list_reply?.id : message.interactive.button_reply?.id)?.trim();
              if (buttonId) {
                await this.conversations.handleInboundText({
                  waMessageId: message.id ?? '',
                  from: message.from,
                  text: buttonId,
                  timestamp: ts,
                });
              }
            } else if (message.type === 'interactive' && message.interactive?.type === 'nfm_reply') {
              // A form the person finished: its token finds the session; the values are checked there, never here.
              const responseJson = message.interactive.nfm_reply?.response_json;
              if (typeof responseJson === 'string') {
                await this.conversations.handleInboundFlow({ waMessageId: message.id ?? '', from: message.from, responseJson, timestamp: ts });
              }
            } else if ((message.type === 'image' && message.image?.id) || (message.type === 'document' && message.document?.id)) {
              // A photo or a file: read it, or import it (AI-5).
              const media = (message.type === 'image' ? message.image : message.document)!;
              await this.conversations.handleInboundFile({
                waMessageId: message.id ?? '',
                from: message.from,
                kind: message.type,
                mediaId: media.id!,
                mimeType: media.mime_type ?? '',
                filename: message.type === 'document' ? message.document?.filename : undefined,
                caption: media.caption,
                timestamp: ts,
              });
            } else if (message.type === 'audio' && message.audio?.id && this.voiceNotes) {
              // A voice note: heard, said back, and answered as typed text. Not awaited: hearing takes a few seconds and
              // Meta wants the webhook answered quickly.
              const voice = { waMessageId: message.id ?? '', from: message.from, mediaId: message.audio.id, mimeType: message.audio.mime_type ?? 'audio/ogg', timestamp: ts };
              void this.voiceNotes.handle(voice).catch((err: Error) => this.logger.error(`Voice note ${message.id ?? '<no id>'} failed: ${err.message}`));
            } else if (message.type && MEDIA_TYPES.has(message.type)) {
              // Voice note, image, document, etc. — acknowledge gracefully.
              await this.conversations.handleInboundMedia({
                waMessageId: message.id ?? '',
                from: message.from,
                mediaType: message.type,
                timestamp: ts,
              });
            }
          } catch (err) {
            // Never fail the webhook for one bad message — Meta would retry the whole batch.
            this.logger.error(
              `Failed to process inbound message ${message.id ?? '<no id>'}: ${
                err instanceof Error ? err.message : String(err)
              }`,
            );
          }
        }
      }
    }
    // Now work on what was saved. What fails here stays saved and is taken up again by the sweep.
    for (const companyId of inboxes.keys()) {
      await this.inbox()?.skip(companyId, taken);
      await this.inbox()?.process(companyId);
    }
    return { received: true };
  }
}
