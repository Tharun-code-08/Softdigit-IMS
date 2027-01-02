import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { isPhoneAppRequest } from '@/common/context/phone-app-request';
import type { RequestUser } from '@/common/types/request-user';
import type { OutboundReply } from '../channels/channel-adapter.interface';
import { UsageCommandService } from '../ai/usage/usage-command.service';
import { wording } from '../assistant/phone-wording';
import { AiSettingsService } from '../settings/ai-settings.service';
import { AnswerCacheService } from './answer-cache.service';
import { DataShortcutsService, matchShortcut } from './data-shortcuts.service';
import { FreeAnswerControlsService } from './free-answer-controls.service';
import { FreeAnswerLogService, type FreeAnswerChannel, type FreeAnswerTier } from './free-answer-log.service';
import { matchHowTo } from './howto';
import { parseTextShortcut } from './text-shortcuts';
import { isGreeting, matchRule } from './rules';

export type FreeAnswer = OutboundReply & {
  /** Filled from live data: WhatsApp gives it the buttons its topic gets when the AI answers. */
  live?: boolean;
  /** Set when the text is a stored model answer: a thumbs-down retires it. */
  cacheEntryId?: string;
};

export type FreeAnswerInput = {
  channel: FreeAnswerChannel;
  companyId: string;
  userId: string;
  text: string;
  /** The person as the ERP sees them; asked for only when an answer needs their permissions or their data. */
  loadUser: () => Promise<RequestUser | null>;
  /** The assistant's previous reply in this chat: "ok" after a question answers it, and is not a thank-you. */
  lastReply?: string | null;
  /** The prompt version stored answers belong to (IN_APP_PROMPT_VERSION). */
  promptVersion: string;
  /** WhatsApp drafts by default; the panel drafts only in a saved conversation. */
  drafting?: boolean;
  /** Asked on the page of one record: an answer that was stored for somebody else is about something else. */
  aboutRecord?: boolean;
};

const whatsApp = (body: string) => body.replace(/\*\*/g, '*');

/** Whether the assistant's last reply was waiting for an answer. A greeting's "what shall we check?" is not. */
function asksSomething(reply: string | null | undefined): boolean {
  return !!reply && reply.includes('?') && !isGreeting(reply);
}

/**
 * Answers that cost no model call, tried before anything is reserved from the person's allowance or counted against
 * the company's limit: greetings and help, tapped questions filled from live data, and "how do I ...?" about the app.
 * Returns null for everything else, which goes to the AI as before. FREE_ANSWERS_ENABLED=false turns this off (the
 * WhatsApp greeting/help/thanks replies, which came before it, stay).
 */
@Injectable()
export class FreeAnswerService {
  private readonly logger = new Logger(FreeAnswerService.name);

  constructor(
    private readonly shortcuts: DataShortcutsService,
    private readonly settings: AiSettingsService,
    private readonly usageCommand: UsageCommandService,
    private readonly log: FreeAnswerLogService,
    private readonly config: ConfigService,
    @Optional() @Inject(AnswerCacheService) private readonly cache: AnswerCacheService | null = null,
    @Optional() @Inject(FreeAnswerControlsService) private readonly controls: FreeAnswerControlsService | null = null,
  ) {}

  /** Builds the cache identity internally so callers never need tenant prompt text or settings. */
  async cacheContext(input: FreeAnswerInput): Promise<string | null> {
    if (!this.cache) return null;
    const user = await input.loadUser();
    if (!user) return null;
    const settings = await this.settings.forCompany(input.companyId);
    return this.cache.contextHash({ channel: input.channel, drafting: input.drafting ?? input.channel === 'WHATSAPP', user, settings });
  }

  async tryAnswer(input: FreeAnswerInput): Promise<FreeAnswer | null> {
    try {
      const found = await this.find(input);
      if (!found) return null;
      await this.log.record({ companyId: input.companyId, userId: input.userId, channel: input.channel, tier: found.tier, key: found.key });
      return found.reply;
    } catch (err) {
      // A free answer is a saving, never a requirement: the AI answers instead.
      this.logger.warn(`Free answer failed for company ${input.companyId}: ${(err as Error).message}`);
      return null;
    }
  }

  private async find(input: FreeAnswerInput): Promise<{ tier: FreeAnswerTier; key: string; reply: FreeAnswer } | null> {
    const { channel, text } = input;
    const enabled = String(this.config.get('FREE_ANSWERS_ENABLED') ?? 'true') !== 'false' && (await this.controls?.get())?.enabled !== false;
    const inApp = channel === 'ASSISTANT';
    if (inApp && !enabled) return null;

    const rule = matchRule(text);
    if (rule && !(rule.name === 'thanks' && asksSomething(input.lastReply))) {
      const reply = !inApp
        ? rule.reply
        : { body: rule.name === 'help' ? wording().capabilities : rule.reply.body };
      return { tier: 'rule', key: rule.name, reply };
    }
    if (!enabled) return null;

    // On WhatsApp "usage" is answered before this (it works even when nothing else does).
    if (inApp && this.usageCommand.detect(text)) {
      return { tier: 'rule', key: 'usage', reply: { body: (await this.usageCommand.replyFor(input.userId, input.companyId)).body } };
    }

    const shortcut = matchShortcut(text);
    if (shortcut) {
      const user = await input.loadUser();
      if (!user) return null;
      const { featureFlags } = await this.settings.forCompany(input.companyId);
      const body = await this.shortcuts.answer(shortcut, user, featureFlags, inApp ? '**' : '*');
      return body ? { tier: 'shortcut', key: shortcut, reply: inApp ? { body } : { body, live: true } } : null;
    }

    const asked = parseTextShortcut(text);
    if (asked) {
      const user = await input.loadUser();
      if (!user) return null;
      const { featureFlags } = await this.settings.forCompany(input.companyId);
      const body = await this.shortcuts.answerText(asked, user, featureFlags, inApp ? '**' : '*');
      return body ? { tier: 'shortcut', key: asked.key, reply: inApp ? { body } : { body, live: true } } : null;
    }

    // Matched twice: the person is loaded only when the question is a known one.
    const user = matchHowTo(text, 'any') ? await input.loadUser() : null;
    const howTo = user ? matchHowTo(text, user.permissions, inApp && isPhoneAppRequest()) : null;
    if (howTo) return { tier: 'howto', key: howTo.id, reply: { body: inApp ? howTo.body : whatsApp(howTo.body) } };

    // Last: an answer the model already gave. Not when the person is answering the assistant's question.
    if (!this.cache || input.aboutRecord || asksSomething(input.lastReply)) return null;
    const contextHash = await this.cacheContext(input);
    if (!contextHash) return null;
    const hit = await this.cache.lookup(input.companyId, text, input.promptVersion, contextHash);
    // Stored answers were written for the panel: one that talks about the panel means nothing on a phone.
    if (!hit || (!inApp && /\b(panel|paperclip|below the chat|card)\b/i.test(hit.answer))) return null;
    return { tier: 'cache', key: hit.id, reply: { body: inApp ? hit.answer : whatsApp(hit.answer), cacheEntryId: hit.id } };
  }
}
