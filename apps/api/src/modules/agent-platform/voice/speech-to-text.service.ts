import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import { oggOpusToPcm, oggSeconds, transcribePcm } from './transcribe-speech';
import type { WavSound } from './wav';

/** `unheard`: not sent to the service (too long, or `unsupported`), so nothing is charged for it. */
export type Transcript = { text: string; seconds: number; unheard?: boolean; unsupported?: boolean };

/** Price of one minute of audio, in millionths of a dollar (OpenAI's whisper-1 / gpt-4o-transcribe: $0.006). */
const DEFAULT_MICROS_PER_MINUTE = 6_000;
/** Amazon Transcribe streaming in Mumbai: $0.01 a minute ($0.0001667 a second), at least 15 seconds a request. */
const TRANSCRIBE_MICROS_PER_MINUTE = 10_000;
const TRANSCRIBE_MIN_SECONDS = 15;
/** The languages that are heard. */
export const SPOKEN_LANGUAGES = ['en-IN', 'hi-IN', 'ta-IN'] as const;
export type SpokenLanguage = (typeof SPOKEN_LANGUAGES)[number];

/**
 * Turns a voice note into text, with Amazon Transcribe in the server's own AWS account
 * (SPEECH_TO_TEXT_PROVIDER=transcribe; the instance role signs the call) or any OpenAI-compatible
 * `/audio/transcriptions` endpoint (SPEECH_TO_TEXT_API_KEY). Off until one of them is set. The language is detected by
 * the service (English, Tamil, Hindi).
 */
@Injectable()
export class SpeechToTextService {
  private readonly logger = new Logger(SpeechToTextService.name);

  constructor(@Optional() private readonly config?: ConfigService) {}

  private get(key: string): string {
    return (this.config?.get<string>(key) ?? '').trim();
  }

  private amazon(): boolean {
    return this.get('SPEECH_TO_TEXT_PROVIDER').toLowerCase() === 'transcribe';
  }

  available(): boolean {
    return this.amazon() || Boolean(this.get('SPEECH_TO_TEXT_API_KEY'));
  }

  model(): string {
    return this.amazon() ? 'amazon-transcribe' : this.get('SPEECH_TO_TEXT_MODEL') || 'whisper-1';
  }

  /** The name usage is recorded under. */
  providerName(): string {
    return this.amazon() ? 'amazon-transcribe' : 'speech-to-text';
  }

  /** Longest voice note heard, in seconds (default 120). */
  maxSeconds(): number {
    const n = Number(this.get('SPEECH_TO_TEXT_MAX_SECONDS'));
    return Number.isFinite(n) && n > 0 ? n : 120;
  }

  /** What `seconds` of audio costs, in millionths of a dollar. */
  costMicros(seconds: number): number {
    const perMinute = Number(this.get('SPEECH_TO_TEXT_MICROS_PER_MINUTE'));
    const rate = Number.isFinite(perMinute) && perMinute >= 0 && this.get('SPEECH_TO_TEXT_MICROS_PER_MINUTE') ? perMinute : this.amazon() ? TRANSCRIBE_MICROS_PER_MINUTE : DEFAULT_MICROS_PER_MINUTE;
    return Math.ceil((Math.max(seconds, this.amazon() ? TRANSCRIBE_MIN_SECONDS : 1) / 60) * rate);
  }

  private client?: TranscribeStreamingClient;

  protected transcribeClient(): Pick<TranscribeStreamingClient, 'send'> {
    this.client ??= new TranscribeStreamingClient({ region: this.get('SPEECH_TO_TEXT_REGION') || this.get('AWS_REGION') || 'ap-south-1' });
    return this.client;
  }

  private languages(): string[] {
    return (this.get('SPEECH_TO_TEXT_LANGUAGES') || SPOKEN_LANGUAGES.join(',')).split(',').map((l) => l.trim()).filter(Boolean);
  }

  private async transcribeWithAmazon(audio: Buffer, signal?: AbortSignal): Promise<Transcript> {
    // WhatsApp voice notes are Ogg Opus; an attached mp3 or m4a file is not heard.
    const length = oggSeconds(audio);
    if (length === null) return { text: '', seconds: 0, unheard: true, unsupported: true };
    if (length > this.maxSeconds() + 5) return { text: '', seconds: length, unheard: true };
    const pcm = await oggOpusToPcm(audio);
    // Transcribe answers in about the time the note takes to play.
    return { text: await transcribePcm(this.transcribeClient(), pcm, this.languages(), signal ?? AbortSignal.timeout(Math.ceil(length + 60) * 1000)), seconds: length };
  }

  async transcribe(audio: Buffer, mimeType: string, signal?: AbortSignal): Promise<Transcript> {
    return this.amazon() ? this.transcribeWithAmazon(audio, signal) : this.transcribeWithService(audio, mimeType, signal);
  }

  /**
   * The words of a question spoken into the app: a WAV file (`audio`) and the sound in it. `language`: what the person speaks, when
   * they said so; else it is picked as for a voice note.
   */
  async transcribeWav(audio: Buffer, sound: WavSound, signal: AbortSignal, language?: SpokenLanguage): Promise<string> {
    if (!this.amazon()) return (await this.transcribeWithService(audio, 'audio/wav', signal, language)).text;
    return transcribePcm(this.transcribeClient(), sound.pcm, language ? [language] : this.languages(), signal, sound.sampleRate);
  }

  private async transcribeWithService(audio: Buffer, mimeType: string, signal?: AbortSignal, language?: SpokenLanguage): Promise<Transcript> {
    const base = (this.get('SPEECH_TO_TEXT_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const type = mimeType.split(';')[0]!.trim() || 'audio/ogg';
    const ext = type.includes('mpeg') || type.includes('mp3') ? 'mp3' : type.includes('mp4') || type.includes('m4a') || type.includes('aac') ? 'm4a' : type.includes('amr') ? 'amr' : type.includes('wav') ? 'wav' : 'ogg';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type }), `voice.${ext}`);
    form.append('model', this.model());
    form.append('response_format', 'verbose_json');
    if (language) form.append('language', language.slice(0, 2));
    // Shop words help the service spell them: product names, units, rupees.
    form.append('prompt', 'A shop owner speaking about stock, orders, bills and payments, in English, Tamil or Hindi. Quantities, rupees, kg, pcs, box.');
    const res = await fetch(`${base}/audio/transcriptions`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.get('SPEECH_TO_TEXT_API_KEY')}` },
      body: form,
      signal: signal ?? AbortSignal.timeout(60_000),
    });
    if (!res.ok) {
      const detail = (await res.text().catch(() => '')).slice(0, 300);
      this.logger.error(`Speech to text failed (${res.status}): ${detail}`);
      throw new Error(`Speech to text failed with status ${res.status}`);
    }
    const body = (await res.json()) as { text?: unknown; duration?: unknown };
    const text = typeof body.text === 'string' ? body.text.trim() : '';
    // Opus voice notes run at about 2 KB a second; used only when the service does not say how long it was.
    const seconds = typeof body.duration === 'number' && Number.isFinite(body.duration) ? body.duration : audio.length / 2_000;
    return { text, seconds };
  }
}
