import { Injectable, Logger, Optional } from '@nestjs/common';
import { AiModelRole, AiUsagePurpose, ChannelLinkStatus, ChatChannel } from '@prisma/client';
import { TenantContext } from '@/common/tenant/tenant-context';
import { PrismaService } from '@/prisma/prisma.service';
import { REPLIES } from '../ai/ai-orchestrator.service';
import { AiGuardrailsService } from '../ai/usage/ai-guardrails.service';
import { microsToCents } from '../ai/usage/model-cost';
import { UsageLimitService } from '../ai/usage/usage-limit.service';
import { UserAllowanceService } from '../ai/usage/user-allowance.service';
import { WhatsAppAdapter } from '../channels/whatsapp/whatsapp.adapter';
import { ConversationService } from '../conversation/conversation.service';
import { SpeechToTextService, type Transcript } from './speech-to-text.service';
import { VoiceReplyService } from './voice-reply.service';

export type InboundVoice = { waMessageId: string; from: string; mediaId: string; mimeType: string; timestamp?: Date };

/** Voice notes up to 4 MB (about half an hour of WhatsApp audio; the length limit below stops it first). */
const MAX_AUDIO_BYTES = 4 * 1024 * 1024;

/** A decision said aloud: a misheard word must never approve a draft, so these get the buttons instead. */
const SPOKEN_DECISION_RE = /^\s*(approve[ds]?|approval|confirm(ed)?|yes|yeah|ok(ay)?|cancel(led)?|reject(ed)?|no)\s*[.!?]*\s*$/i;

/**
 * A voice note from a linked staff number is heard (speech to text), said back in one line so the person can check
 * the words, and then answered exactly as if they had typed it: questions, drafts, edits. The transcript is the
 * message kept in the chat, so the web history shows what was said. Hearing is charged to the person's monthly AI
 * allowance. Without a speech service, or with the allowance used up, the person is asked to type instead.
 */
@Injectable()
export class VoiceNoteService {
  private readonly logger = new Logger(VoiceNoteService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly speech: SpeechToTextService,
    private readonly adapter: WhatsAppAdapter,
    private readonly conversations: ConversationService,
    private readonly usage: UsageLimitService,
    private readonly allowance: UserAllowanceService,
    private readonly guardrails: AiGuardrailsService,
    @Optional() private readonly voiceReply?: VoiceReplyService,
  ) {}

  async handle(inbound: InboundVoice): Promise<void> {
    if (!this.speech.available()) {
      await this.conversations.handleInboundMedia({ waMessageId: inbound.waMessageId, from: inbound.from, mediaType: 'audio', ...(inbound.timestamp ? { timestamp: inbound.timestamp } : {}) });
      return;
    }
    // Meta delivers a message again when it is unsure we got it: never hear (and charge) it twice.
    if (inbound.waMessageId && (await this.prisma.message.findUnique({ where: { waMessageId: inbound.waMessageId }, select: { id: true } }))) return;
    const link = await this.prisma.userChannelLink.findUnique({ where: { channel_phoneNumber: { channel: ChatChannel.WHATSAPP, phoneNumber: inbound.from } } });
    if (!link || link.status !== ChannelLinkStatus.ACTIVE) return;

    // Before anything is paid for: AI switched off, stopped or over budget means the note is not listened to.
    const gate = await this.guardrails.gate(AiUsagePurpose.WHATSAPP, link.companyId);
    if (!gate.allowed) {
      await this.sayLater(link.id, inbound.from, gate.reason === 'tenant_paused' ? REPLIES.switchedOff : REPLIES.paused);
      return;
    }
    if (!(await this.allowance.hasRoom(link.userId))) {
      await this.sayLater(link.id, inbound.from, 'Your AI allowance for this month is used up, so I can’t listen to voice notes right now. Please type your message.');
      return;
    }
    let transcript: Transcript;
    try {
      void this.adapter.markRead(inbound.waMessageId, { typing: true }).catch(() => undefined);
      const audio = (await this.adapter.downloadMedia(inbound.mediaId, MAX_AUDIO_BYTES)).buffer;
      transcript = await this.speech.transcribe(audio, inbound.mimeType);
    } catch (err) {
      this.logger.warn(`Could not hear voice note ${inbound.waMessageId}: ${err instanceof Error ? err.message : String(err)}`);
      await this.sayLater(link.id, inbound.from, 'I couldn’t listen to that voice note just now. Please try again, or type it.');
      return;
    }
    if (!transcript.unheard) await this.charge(link.companyId, link.userId, transcript.seconds);

    if (transcript.unsupported) {
      await this.sayLater(link.id, inbound.from, 'I can only listen to voice notes recorded in WhatsApp, not attached audio files. Please record it here, or type it.');
      return;
    }
    const text = transcript.text.replace(/\s+/g, ' ').trim().slice(0, 1_000);
    if (transcript.seconds > this.speech.maxSeconds() + 5) {
      await this.sayLater(link.id, inbound.from, `That voice note is long. Please keep voice notes under ${Math.round(this.speech.maxSeconds() / 60)} minutes, or send a photo or a typed list.`);
      return;
    }
    if (!text) {
      await this.sayLater(link.id, inbound.from, 'I couldn’t make out any words in that voice note. Please try again closer to the phone, or type it.');
      return;
    }
    if (SPOKEN_DECISION_RE.test(text)) {
      await this.sayLater(link.id, inbound.from, `🎤 I heard “${text}”. To approve or cancel a draft, please tap its button, so nothing is approved by a misheard word.`);
      return;
    }
    // Kept as the person's message and answered as typed text; the line said back first lets them catch a misheard figure.
    // Said back first, so the phone shows what was heard before the answer to it.
    await this.sayLater(link.id, inbound.from, `🎤 I heard: “${text}”`);
    await this.conversations.handleInboundText({ waMessageId: inbound.waMessageId, from: inbound.from, text, ...(inbound.timestamp ? { timestamp: inbound.timestamp } : {}) });
    // Spoken to, so the answer is also spoken (Indian English, female voice), after the written one.
    if (this.voiceReply?.available()) {
      const heard = await this.prisma.message.findUnique({ where: { waMessageId: inbound.waMessageId }, select: { conversationId: true, createdAt: true } });
      if (heard) {
        void this.voiceReply
          .speakReplyTo({ companyId: link.companyId, userId: link.userId, conversationId: heard.conversationId, after: heard.createdAt, to: inbound.from })
          .catch((err: Error) => this.logger.warn(`Voice reply failed: ${err.message}`));
      }
    }
  }

  private async charge(companyId: string, userId: string, seconds: number): Promise<void> {
    const costMicros = this.speech.costMicros(seconds);
    try {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, () =>
        this.usage.record({
          companyId,
          conversationId: null,
          userId,
          model: this.speech.model(),
          role: AiModelRole.INTENT,
          purpose: AiUsagePurpose.WHATSAPP,
          provider: this.speech.providerName(),
          inputTokens: 0,
          outputTokens: 0,
          costMicros,
          costCents: microsToCents(costMicros),
          toolDurationMs: null,
          toolErrors: 0,
          durationMs: Math.round(seconds * 1000),
        }),
      );
    } catch (err) {
      this.logger.error(`Failed to record voice note usage: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /** A line in the person's current chat (kept in its history), sent through the usual outbound queue. */
  private async sayLater(linkId: string, to: string, body: string): Promise<void> {
    const conversation = await this.prisma.conversation.findFirst({ where: { userChannelLinkId: linkId, deletedAt: null }, orderBy: { lastMessageAt: 'desc' } });
    if (conversation) await this.conversations.queueOutbound(conversation, to, body);
    else await this.adapter.sendText({ to, body });
  }
}
