import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiModelRole, AiUsagePurpose, ChatMessageStatus, MessageDirection } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { microsToCents } from '../ai/usage/model-cost';
import { UsageLimitService } from '../ai/usage/usage-limit.service';
import { TextToSpeechService } from './text-to-speech.service';

const WAIT_MS = 90_000;
const POLL_MS = 1_000;

/**
 * Someone who spoke gets spoken to: the first reply to their voice note is also sent as a voice message (the written
 * reply still goes first, so figures can be read). The voice message is not kept as a chat message, so the website shows
 * the written reply only. The reply is waited for in the chat, read aloud by TextToSpeechService
 * and sent as a WhatsApp audio message. Reading aloud is charged to the person's AI allowance. A failure only logs:
 * the written reply has already gone.
 */
@Injectable()
export class VoiceReplyService {
  private readonly logger = new Logger(VoiceReplyService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly tts: TextToSpeechService,
    private readonly usage: UsageLimitService,
    @Optional() private readonly config?: ConfigService,
  ) {}

  available(): boolean {
    return this.tts.available();
  }

  /** Waits for the reply to `inboundMessageId` in its chat and sends it again as a voice message. */
  async speakReplyTo(input: { companyId: string; userId: string; conversationId: string; after: Date; to: string }, waitMs = WAIT_MS, pollMs = POLL_MS): Promise<boolean> {
    const deadline = Date.now() + waitMs;
    let reply: { body: string | null } | null = null;
    while (!reply && Date.now() < deadline) {
      reply = await this.prisma.message.findFirst({
        // Only once the written reply has reached WhatsApp, so the voice comes after it.
        where: { conversationId: input.conversationId, direction: MessageDirection.OUT, status: ChatMessageStatus.SENT, createdAt: { gt: input.after }, body: { not: null }, NOT: { body: { startsWith: '🎤 I heard' } } },
        orderBy: { createdAt: 'asc' },
        select: { body: true },
      });
      if (!reply) await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
    if (!reply?.body) return false;
    try {
      const speech = await this.tts.speak(reply.body);
      if (!speech) return false;
      await this.charge(input.companyId, input.userId, input.conversationId, speech.characters);
      const mediaId = await this.upload(speech.audio, speech.mimeType);
      await this.post({ messaging_product: 'whatsapp', to: input.to, type: 'audio', audio: { id: mediaId } });
      return true;
    } catch (err) {
      this.logger.warn(`Could not send the voice reply: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  private async charge(companyId: string, userId: string, conversationId: string, characters: number): Promise<void> {
    const costMicros = this.tts.costMicros(characters);
    try {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
        this.usage.record({
          companyId,
          conversationId,
          userId,
          model: `polly-neural-${this.tts.voice().toLowerCase()}`,
          role: AiModelRole.INTENT,
          purpose: AiUsagePurpose.WHATSAPP,
          provider: 'text-to-speech',
          inputTokens: 0,
          outputTokens: 0,
          costMicros,
          costCents: microsToCents(costMicros),
          toolDurationMs: null,
          toolErrors: 0,
        }),
      );
    } catch (err) {
      this.logger.error(`Failed to record voice reply usage: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  private setting(key: string): string {
    return (this.config?.get<string>(key) ?? '').trim();
  }

  private apiUrl(): string {
    return this.setting('WHATSAPP_API_URL').replace(/\/+$/, '') || 'https://graph.facebook.com/v20.0';
  }

  /** Uploads the audio to Meta and returns its media id (WhatsApp sends media by id). */
  private async upload(audio: Buffer, mimeType: string): Promise<string> {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', mimeType);
    form.append('file', new Blob([new Uint8Array(audio)], { type: mimeType }), 'reply.ogg');
    const res = await fetch(`${this.apiUrl()}/${this.setting('WHATSAPP_PHONE_NUMBER_ID')}/media`, {
      method: 'POST',
      headers: { authorization: `Bearer ${this.setting('WHATSAPP_ACCESS_TOKEN')}` },
      body: form,
      signal: AbortSignal.timeout(30_000),
    });
    const body = (await res.json().catch(() => ({}))) as { id?: string; error?: { message?: string } };
    if (!res.ok || !body.id) throw new Error(`Meta media upload failed (${res.status}): ${body.error?.message ?? 'no id'}`);
    return body.id;
  }

  private async post(message: Record<string, unknown>): Promise<void> {
    const res = await fetch(`${this.apiUrl()}/${this.setting('WHATSAPP_PHONE_NUMBER_ID')}/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${this.setting('WHATSAPP_ACCESS_TOKEN')}` },
      body: JSON.stringify(message),
      signal: AbortSignal.timeout(30_000),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: { message?: string } };
      throw new Error(`Meta send failed (${res.status}): ${body.error?.message ?? 'unknown error'}`);
    }
  }
}
