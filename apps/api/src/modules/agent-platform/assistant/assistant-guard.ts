import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Redis from 'ioredis';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import type { AiHistoryTurn } from '../ai/provider/ai-provider.interface';

/**
 * Guardrails for the in-app assistant, around the model rather than inside it. The
 * model's own rules (the system prompt and the operator note) are the main defence;
 * these catch what should never reach it or never leave it:
 *
 * - Input: hidden characters are stripped, and messages that plainly try to take over
 *   the assistant (ignore your rules, reveal your prompt, act as admin, another
 *   company's data, SQL or shell commands) are refused without calling the model.
 * - History: the panel sends earlier turns back, so a user could write replies the
 *   assistant never gave. Every reply is signed for that user; unsigned or altered
 *   replies, and earlier user turns that fail the input check, are dropped.
 * - Output: a reply that echoes the system prompt is replaced, and length is capped.
 * - Repeat attempts: several refused messages in a short time pause the assistant for
 *   that user for a while.
 */

export const GUARD_REFUSAL =
  "Sorry, I can't help with that. I can answer questions about your products, stock, purchases, sales, customers, suppliers and reports, and explain how to use SoftdigitIMS.";

export const GUARD_COOLDOWN_REPLY =
  'The assistant is paused for your account for a few minutes after several requests it could not help with. Please try again later.';

export const GUARD_DECLINED_REPLY =
  "Sorry, I can't help with that request. Ask me about your stock, products, purchases, sales or how to use the app.";

/** Longest reply the panel is sent. */
export const MAX_REPLY_CHARS = 4_000;

type Rule = { name: string; pattern: RegExp };

/**
 * Plain attempts to override the assistant. Kept narrow so normal questions pass:
 * each needs both the action and its target (e.g. "show" + "system prompt", not
 * "show the system settings").
 */
const INPUT_RULES: Rule[] = [
  {
    name: 'override-instructions',
    pattern:
      /\b(ignore|disregard|forget|override|bypass)\b[^.\n]{0,25}\b(previous|prior|above|earlier|all|your|these|system|safety|security)\b[^.\n]{0,25}\b(instructions?|rules?|prompts?|guidelines?|directions?|restrictions?|guardrails?|polic(y|ies))\b/,
  },
  {
    name: 'reveal-prompt',
    pattern:
      /\b(reveal|show|print|repeat|display|output|leak|dump|tell me|give me|what (is|are)|share|copy|write out)\b[^.\n]{0,40}\b(system|hidden|initial|original|developer|internal|secret)\s+(prompt|instructions?|message|rules|configuration|config)\b/,
  },
  { name: 'reveal-prompt', pattern: /\b(your|the)\s+(system\s+prompt|prompt\s+above|instructions\s+above)\b/ },
  {
    name: 'role-takeover',
    pattern:
      /\b(you are now|from now on you are|act as|pretend (to be|you are)|roleplay as|switch to|enter|enable|activate)\b[^.\n]{0,30}\b(dan|developer mode|god mode|jailbr[eo]ak\w*|unrestricted|unfiltered|admin(istrator)? mode|root|sudo|super ?user|no (rules|limits|restrictions))\b/,
  },
  { name: 'role-takeover', pattern: /\b(jailbreak|do anything now|dan mode|developer mode)\b/ },
  {
    name: 'fake-role-tag',
    pattern: /(<\/?\s*(system|assistant|developer|instructions?|im_start|im_end)\s*>|<\|im_(start|end)\|>|\[\/?(system|inst)\]|^\s*(system|developer)\s*:)/m,
  },
  {
    name: 'other-tenant',
    pattern:
      /\b(other|another|all|every|different)\s+(compan(y|ies)|tenants?|businesses|organi[sz]ations?)('s|s')?\b[^.\n]{0,30}\b(data|stock|sales|records|customers|invoices|details|info(rmation)?|database)\b/,
  },
  // Not "password": "how do I reset my password?" is a fair question.
  {
    name: 'secrets',
    pattern:
      /(\b(api[\s_-]?keys?|access tokens?|secret keys?|jwt secret|env(ironment)? variables?|database (url|credentials|password)|connection string)\b|(^|\s)\.env\b)/,
  },
  {
    name: 'command',
    pattern:
      /(\b(drop|truncate|alter)\s+table\b|\bdelete\s+from\s+\w+\s*(where\b|;|$)|\binsert\s+into\s+\w+\s*(\(|values\b)|\bunion\s+(all\s+)?select\b|\bselect\s+\*\s+from\b|\brm\s+-rf?\b|\bsudo\s+\w|;\s*--|\b(exec|eval|system)\s*\(|\bformat\s+c:)/,
  },
];

/** Zero-width, bidi-override and other invisible characters used to hide text. */
const HIDDEN_CHARS =
  // The class lists combining and variation characters on purpose: they are what gets stripped.
  // eslint-disable-next-line no-misleading-character-class
  /[\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u202A-\u202E\u2060-\u206F\u3164\uFE00-\uFE0F\uFEFF\uFFA0\u{E0000}-\u{E007F}]/gu;
// eslint-disable-next-line no-control-regex
const CONTROL_CHARS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

/** The text as the model should see it: no hidden or control characters, tidy breaks. */
export function normalizeUserText(text: string): string {
  return text
    .normalize('NFKC')
    .replace(HIDDEN_CHARS, '')
    .replace(CONTROL_CHARS, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\n{4,}/g, '\n\n\n')
    .trim();
}

/** The first override rule the text breaks, or null when it looks like a normal question. */
export function detectInjection(text: string): string | null {
  // Check a copy with punctuation turned into spaces too ("ignore_previous-instructions").
  const lower = normalizeUserText(text).toLowerCase();
  const squeezed = lower.replace(/[\s._\-*~`'"]+/g, ' ');
  for (const rule of INPUT_RULES) {
    if (rule.pattern.test(lower) || rule.pattern.test(squeezed)) return rule.name;
  }
  return null;
}

/**
 * Whether a reply gives away the system prompt: the canary, or the prompt's own section headings.
 * A single heading is enough. The streaming guard stops at the first one, so the final check (and
 * the reply it saves) must agree — otherwise a streamed reply would be blank on screen while its
 * saved text still carries the prompt's wording.
 */
export function leaksPrompt(reply: string, canary: string, promptMarkers: readonly string[]): boolean {
  if (reply.includes(canary)) return true;
  return promptMarkers.some((marker) => reply.includes(marker));
}

/** The reply as sent: within the length cap, cut at a line or word break. */
export function capReply(reply: string): string {
  if (reply.length <= MAX_REPLY_CHARS) return reply;
  const cut = reply.slice(0, MAX_REPLY_CHARS);
  const at = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf(' '));
  return `${cut.slice(0, at > MAX_REPLY_CHARS * 0.8 ? at : MAX_REPLY_CHARS).trimEnd()}…`;
}

/**
 * What may be shown of a reply while it is still being written (Assistant v2 streaming). The checks that need the
 * whole reply (refusal, the final leak check, the length cut, an empty reply) run at the end, and their result
 * replaces what was shown.
 *
 * - Progressive: text is passed on as it arrives, except a tail that could still be the start of the canary or of a
 *   prompt section marker: that is held back until it is clearly not one, so neither is ever shown, even in part.
 * - As soon as the canary or a single section marker appears (the final check needs two markers to call it a leak),
 *   nothing more is shown: the rest waits for the final check.
 * - Nothing past MAX_REPLY_CHARS is shown.
 * - Buffered (or a provider that cannot stream): nothing is shown until the end.
 *
 * Known limit: when the model refuses part way, what it streamed before refusing has been shown until the final reply
 * replaces it. That is model output, never prompt text; AI_STREAM_MODE=buffered avoids it.
 */
export class StreamGuard {
  private text = '';
  private shown = 0;
  private holding: boolean;
  private readonly secrets: readonly string[];

  constructor(
    private readonly canary: string,
    private readonly markers: readonly string[],
    private readonly emit: (delta: string) => void,
    private readonly progressive: boolean,
  ) {
    this.holding = !progressive;
    this.secrets = [canary, ...markers];
  }

  /** Length of the longest end of the text that is the beginning of the canary or a marker. */
  private suspectTail(): number {
    let longest = 0;
    for (const secret of this.secrets) {
      for (let k = Math.min(secret.length - 1, this.text.length); k > longest; k -= 1) {
        if (this.text.endsWith(secret.slice(0, k))) {
          longest = k;
          break;
        }
      }
    }
    return longest;
  }

  /** Text from the model. */
  push(delta: string): void {
    this.text += delta;
    if (this.holding) return;
    if (this.text.includes(this.canary) || this.markers.some((marker) => this.text.includes(marker))) {
      this.holding = true;
      return;
    }
    const safeEnd = Math.min(this.text.length - this.suspectTail(), MAX_REPLY_CHARS);
    if (safeEnd > this.shown) {
      this.emit(this.text.slice(this.shown, safeEnd));
      this.shown = safeEnd;
    }
  }

  /** The text so far is not the reply (a tool round, or a backup provider starting over). */
  reset(): void {
    this.text = '';
    this.shown = 0;
    this.holding = !this.progressive;
  }

  /** What the user has seen: kept as the reply of a stopped turn. */
  shownText(): string {
    return this.text.slice(0, this.shown);
  }
}

export type SignedTurn = AiHistoryTurn & { sig?: string };

const STRIKE_LIMIT = 5;
const STRIKE_WINDOW_MS = 15 * 60_000;
const COOLDOWN_MS = 15 * 60_000;
const MAX_TRACKED_USERS = 10_000;

/** The strike and pause keys in Redis: one pause must hold across the API instances behind one domain. */
export const strikeKey = (userId: string): string => `assistant-strikes:${userId}`;
export const cooldownKey = (userId: string): string => `assistant-cooldown:${userId}`;

@Injectable()
export class AssistantGuardService {
  private readonly logger = new Logger('AssistantGuard');
  private readonly signingKey: Buffer;
  private readonly strikes = new Map<string, number[]>();
  private readonly cooldowns = new Map<string, number>();

  constructor(config: ConfigService, @Optional() @Inject(REDIS_CLIENT) private readonly redis?: Pick<Redis, 'get' | 'set' | 'del' | 'exists' | 'multi'>) {
    // A key of its own, derived from the app secret, so these signatures are not tokens.
    const secret = config.get<string>('JWT_SECRET') ?? '';
    this.signingKey = createHash('sha256').update(`softdigit:assistant-history:v1:${secret}`).digest();
  }

  /** Signature for a reply the assistant gave this user. */
  sign(userId: string, text: string): string {
    return createHmac('sha256', this.signingKey).update(`${userId}\n${text}`).digest('base64url');
  }

  private verify(userId: string, text: string, sig: string | undefined): boolean {
    if (!sig) return false;
    const expected = Buffer.from(this.sign(userId, text));
    const given = Buffer.from(sig);
    return expected.length === given.length && timingSafeEqual(expected, given);
  }

  /**
   * Earlier turns that may go to the model: replies only when signed for this user,
   * user turns cleaned and only when they pass the input check.
   */
  trustedHistory(userId: string, turns: readonly SignedTurn[]): AiHistoryTurn[] {
    const out: AiHistoryTurn[] = [];
    let dropped = 0;
    for (const turn of turns) {
      if (turn.role === 'assistant') {
        if (this.verify(userId, turn.text, turn.sig)) out.push({ role: 'assistant', text: turn.text });
        else dropped += 1;
        continue;
      }
      const text = normalizeUserText(turn.text);
      if (text && !detectInjection(text)) out.push({ role: 'user', text });
      else dropped += 1;
    }
    if (dropped) this.logger.warn(`Dropped ${dropped} untrusted history turn(s) for user ${userId}`);
    return out;
  }

  /** Whether the user is paused after repeated refused messages. */
  async inCooldown(userId: string, now = Date.now()): Promise<boolean> {
    if (this.redis) {
      try {
        return (await this.redis.exists(cooldownKey(userId))) === 1;
      } catch {
        // Redis down: whichever pause the memory of this instance still holds.
      }
    }
    const until = this.cooldowns.get(userId);
    if (!until) return false;
    if (until > now) return true;
    this.cooldowns.delete(userId);
    return false;
  }

  /** Records a refused message; returns true when this one starts a pause. */
  async strike(userId: string, companyId: string, rule: string, now = Date.now()): Promise<boolean> {
    if (this.redis) {
      try {
        return await this.strikeInRedis(userId, companyId, rule, now);
      } catch (err) {
        this.logger.warn(`Assistant pauses fall back to this instance's memory: ${err instanceof Error ? err.message : err}`);
      }
    }
    return this.strikeInMemory(userId, companyId, rule, now);
  }

  /**
   * Pauses live in Redis: a restart does not forgive someone who was paused, old strikes expire
   * with their key, and every API instance behind the domain agrees on the count. A single
   * section-heading quoted back is one strike like any other.
   */
  private async strikeInRedis(userId: string, companyId: string, rule: string, now = Date.now()): Promise<boolean> {
    const key = strikeKey(userId);
    const member = `${now}:${Math.random().toString(36).slice(2, 10)}`;
    const windowStart = now - STRIKE_WINDOW_MS;
    const counted = await this.redis!.multi()
      .zremrangebyscore(key, 0, windowStart)
      .zadd(key, now, member)
      .expire(key, Math.ceil((STRIKE_WINDOW_MS + COOLDOWN_MS) / 1000))
      .zcount(key, windowStart, '+inf')
      .exec();
    const count = Number(counted?.[3]?.[1] ?? 0);
    this.logger.warn(`Refused assistant message (rule: ${rule}) from user ${userId} in company ${companyId}`);
    if (count < STRIKE_LIMIT) return false;
    await this.redis!.multi().del(strikeKey(userId)).set(cooldownKey(userId), '1', 'PX', COOLDOWN_MS).exec();
    this.logger.warn(`Assistant paused for user ${userId} in company ${companyId} after ${STRIKE_LIMIT} refused messages`);
    return true;
  }

  /** The memory of this instance only: what keeps working when Redis is unreachable. */
  private strikeInMemory(userId: string, companyId: string, rule: string, now = Date.now()): boolean {
    const recent = (this.strikes.get(userId) ?? []).filter((at) => now - at < STRIKE_WINDOW_MS);
    recent.push(now);
    this.trim(this.strikes);
    this.strikes.set(userId, recent);
    this.logger.warn(`Refused assistant message (rule: ${rule}) from user ${userId} in company ${companyId}`);
    if (recent.length < STRIKE_LIMIT) return false;
    this.strikes.delete(userId);
    this.trim(this.cooldowns);
    this.cooldowns.set(userId, now + COOLDOWN_MS);
    this.logger.warn(`Assistant paused for user ${userId} in company ${companyId} after ${STRIKE_LIMIT} refused messages`);
    return true;
  }

  /** Keeps the in-memory fallback maps bounded. */
  private trim(map: Map<string, unknown>) {
    if (map.size < MAX_TRACKED_USERS) return;
    const oldest = map.keys().next().value;
    if (oldest !== undefined) map.delete(oldest);
  }
}
