import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AiUsagePurpose } from '@prisma/client';
import { createHash } from 'node:crypto';
import type Redis from 'ioredis';
import { readAppVersion } from '@/common/auth/app-version';
import { REDIS_CLIENT } from '@/common/cache/redis.provider';
import { isPhoneAppRequest } from '@/common/context/phone-app-request';
import type { RequestUser } from '@/common/types/request-user';
import { phoneOffFor, type PhoneSection } from '@/modules/platform-notifications/phone-switches';
import { PlatformReleasesService } from '@/modules/platform-notifications/platform-releases.service';
import { REPLIES, allowanceReachedReply } from '../ai/ai-orchestrator.service';
import { AiGuardrailsService } from '../ai/usage/ai-guardrails.service';
import { UsageLimitService } from '../ai/usage/usage-limit.service';
import { UserAllowanceService, type AllowanceView } from '../ai/usage/user-allowance.service';
import { chargeSpeech } from './speech-charge';
import { SpeechToTextService, type SpokenLanguage } from './speech-to-text.service';
import { readWav } from './wav';

type HeaderBag = Record<string, string | string[] | undefined>;
export type SpokenQuestion = { audio?: Buffer; clientKey?: string; language?: SpokenLanguage };
/** `text` is empty when no words were heard. */
export type HeardQuestion = { text: string; seconds: number };
export type VoiceAnswer = HeardQuestion & { usage: AllowanceView };

/** How long the words are given again for the same recording. */
const KEPT_SECONDS = 10 * 60;
/** Transcribe answers in about the time the sound takes to play. */
const WAIT_SECONDS = 30;
/** A recorder that is told to end at the limit runs on for a moment. */
const GRACE_SECONDS = 1;
/** As long as a typed question may be. */
const MOST_LETTERS = 2_000;
const HEARING = 'hearing';
/** Ask AI as a whole, and speaking in it: either one switched off closes it. */
const SWITCHES: readonly PhoneSection[] = ['assistant', 'assistant-voice'];

const words = (err: unknown) => (err instanceof Error ? err.message : String(err));

/**
 * A question spoken into the app, as words: they go into the box for the person to check, and nothing is asked or approved with
 * them here. The sound is never stored and the log never holds the words; both are only kept for ten minutes as an answer to the
 * same recording sent again, so that a lost answer is not paid for twice. Off unless SPEECH_APP_ENABLED is true.
 */
@Injectable()
export class VoiceQuestionService {
  private readonly logger = new Logger(VoiceQuestionService.name);

  constructor(
    private readonly speech: SpeechToTextService,
    private readonly usage: UsageLimitService,
    private readonly allowance: UserAllowanceService,
    private readonly guardrails: AiGuardrailsService,
    private readonly releases: PlatformReleasesService,
    private readonly config: ConfigService,
    @Inject(REDIS_CLIENT) private readonly redis: Pick<Redis, 'get' | 'set' | 'del'>,
  ) {}

  /** Whether the app may offer a microphone to whoever asks. AI switched off for the workspace is the caller's to say. */
  async open(headers: HeaderBag): Promise<boolean> {
    if (String(this.config.get('SPEECH_APP_ENABLED') ?? '').trim().toLowerCase() !== 'true' || !this.speech.available()) return false;
    if (!isPhoneAppRequest()) return true;
    const { switches } = await this.releases.phoneRules();
    const off = phoneOffFor(switches, readAppVersion(headers));
    return !SWITCHES.some((section) => off.includes(section));
  }

  async hear(user: RequestUser & { companyId: string }, question: SpokenQuestion, headers: HeaderBag): Promise<VoiceAnswer> {
    if (!(await this.open(headers))) throw new ServiceUnavailableException({ code: 'VOICE_UNAVAILABLE', message: 'Speaking is not available right now. Type your question.' });
    const gate = await this.guardrails.gate(AiUsagePurpose.ASSISTANT, user.companyId);
    if (!gate.allowed) throw new ForbiddenException({ code: 'AI_OFF', message: gate.reason === 'tenant_paused' ? REPLIES.switchedOff : REPLIES.paused });

    const { audio, clientKey, language } = question;
    if (!clientKey) throw new BadRequestException({ code: 'CLIENT_KEY_REQUIRED', message: 'Send a clientKey that names this recording.' });
    if (!audio?.length) throw new BadRequestException({ code: 'AUDIO_REQUIRED', message: 'Send a recording.' });
    // By the sound too: a key used again for another recording gives that one's words.
    const key = `ai:voice:${user.companyId}:${user.id}:${clientKey}:${createHash('sha256').update(audio).digest('hex').slice(0, 32)}`;
    const kept = await this.kept(key);
    if (kept) return this.answer(user, kept);

    if (!(await this.allowance.hasRoom(user.id))) {
      const { resetsAt } = await this.allowance.view(user.id);
      throw new ForbiddenException({ code: 'AI_ALLOWANCE_USED', message: allowanceReachedReply(new Date(resetsAt)), details: { resetsAt } });
    }
    const sound = readWav(audio);
    if (!sound) throw new BadRequestException({ code: 'AUDIO_NOT_READABLE', message: 'That recording could not be read. Try again, or type your question.' });
    const most = this.maxSeconds();
    if (sound.seconds > most + GRACE_SECONDS) throw new BadRequestException({ code: 'AUDIO_TOO_LONG', message: `Keep it under ${most} seconds.` });

    const wait = Math.ceil(sound.seconds) + WAIT_SECONDS;
    if (!(await this.claim(key, wait + WAIT_SECONDS))) throw inProgress();
    let text: string;
    try {
      text = (await this.speech.transcribeWav(audio, sound, AbortSignal.timeout(wait * 1000), language)).replace(/\s+/g, ' ').trim().slice(0, MOST_LETTERS);
    } catch (err) {
      // Given back, so that the same recording can be sent again at once.
      await this.redis.del(key).catch(() => undefined);
      this.logger.warn(`A spoken question of ${sound.seconds.toFixed(1)} s was not heard (${language ?? 'any language'}): ${words(err)}`);
      throw new ServiceUnavailableException({ code: 'VOICE_NOT_HEARD', message: 'I could not hear that. Try again, or type your question.' });
    }
    // The question itself is a turn of its own, and is the one that counts for the day.
    await chargeSpeech(this.usage, this.speech, this.logger, { companyId: user.companyId, userId: user.id, seconds: sound.seconds, purpose: AiUsagePurpose.ASSISTANT, round: 1 });
    const heard: HeardQuestion = { text, seconds: Math.round(sound.seconds * 10) / 10 };
    await this.redis.set(key, JSON.stringify(heard), 'EX', KEPT_SECONDS).catch((err: unknown) => this.logger.warn(`Could not keep the words of a spoken question: ${words(err)}`));
    this.logger.log(`A spoken question of ${heard.seconds} s was heard (${language ?? 'any language'}): ${text ? 'words' : 'no words'}`);
    return this.answer(user, heard);
  }

  private maxSeconds(): number {
    const set = Number(this.config.get('SPEECH_APP_MAX_SECONDS'));
    return Number.isFinite(set) && set >= 5 && set <= 120 ? set : 30;
  }

  private async answer(user: RequestUser, heard: HeardQuestion): Promise<VoiceAnswer> {
    return { ...heard, usage: await this.allowance.view(user.id) };
  }

  /** The words already given for this recording. Redis out of reach: it is heard again, which costs half a cent at most. */
  private async kept(key: string): Promise<HeardQuestion | null> {
    let value: string | null;
    try {
      value = await this.redis.get(key);
    } catch (err) {
      this.logger.warn(`Could not look for a spoken question heard before: ${words(err)}`);
      return null;
    }
    if (value === HEARING) throw inProgress();
    return value ? (JSON.parse(value) as HeardQuestion) : null;
  }

  /** One hearing at a time for a recording. The claim ends by itself when its server died. */
  private async claim(key: string, seconds: number): Promise<boolean> {
    try {
      return (await this.redis.set(key, HEARING, 'EX', seconds, 'NX')) === 'OK';
    } catch {
      return true;
    }
  }
}

const inProgress = () => new ConflictException({ code: 'VOICE_IN_PROGRESS', message: 'That recording is being heard already.' });
