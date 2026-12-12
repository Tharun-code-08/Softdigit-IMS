import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

export type Transcript = { text: string; seconds: number };

/** Price of one minute of audio, in millionths of a dollar (OpenAI's whisper-1 / gpt-4o-transcribe: $0.006). */
const DEFAULT_MICROS_PER_MINUTE = 6_000;

/**
 * Turns a voice note into text through any OpenAI-compatible `/audio/transcriptions` endpoint (OpenAI, Groq,
 * Fireworks...). Off unless SPEECH_TO_TEXT_API_KEY is set, so nothing changes for a server that has not chosen one.
 * The language is detected by the service (English, Tamil, Hindi and mixed speech).
 */
@Injectable()
export class SpeechToTextService {
  private readonly logger = new Logger(SpeechToTextService.name);

  constructor(@Optional() private readonly config?: ConfigService) {}

  private get(key: string): string {
    return (this.config?.get<string>(key) ?? '').trim();
  }

  available(): boolean {
    return Boolean(this.get('SPEECH_TO_TEXT_API_KEY'));
  }

  model(): string {
    return this.get('SPEECH_TO_TEXT_MODEL') || 'whisper-1';
  }

  /** Longest voice note heard, in seconds (default 120). */
  maxSeconds(): number {
    const n = Number(this.get('SPEECH_TO_TEXT_MAX_SECONDS'));
    return Number.isFinite(n) && n > 0 ? n : 120;
  }

  /** What `seconds` of audio costs, in millionths of a dollar. */
  costMicros(seconds: number): number {
    const perMinute = Number(this.get('SPEECH_TO_TEXT_MICROS_PER_MINUTE'));
    const rate = Number.isFinite(perMinute) && perMinute >= 0 && this.get('SPEECH_TO_TEXT_MICROS_PER_MINUTE') ? perMinute : DEFAULT_MICROS_PER_MINUTE;
    return Math.ceil((Math.max(seconds, 1) / 60) * rate);
  }

  async transcribe(audio: Buffer, mimeType: string, signal?: AbortSignal): Promise<Transcript> {
    const base = (this.get('SPEECH_TO_TEXT_BASE_URL') || 'https://api.openai.com/v1').replace(/\/+$/, '');
    const type = mimeType.split(';')[0]!.trim() || 'audio/ogg';
    const ext = type.includes('mpeg') || type.includes('mp3') ? 'mp3' : type.includes('mp4') || type.includes('m4a') || type.includes('aac') ? 'm4a' : type.includes('amr') ? 'amr' : 'ogg';
    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(audio)], { type }), `voice.${ext}`);
    form.append('model', this.model());
    form.append('response_format', 'verbose_json');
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
