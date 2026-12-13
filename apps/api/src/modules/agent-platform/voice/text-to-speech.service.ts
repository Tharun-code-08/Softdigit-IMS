import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PollyClient, SynthesizeSpeechCommand } from '@aws-sdk/client-polly';

export type Speech = { audio: Buffer; mimeType: string; characters: number };

/** Amazon Polly neural voices cost $16 per million characters: 16 millionths of a dollar each. */
const MICROS_PER_CHARACTER = 16;
/** The longest reply read aloud; a longer one is read up to here and points to the written reply. */
const MAX_SPOKEN = 900;

/**
 * Reads a reply aloud with Amazon Polly: Kajal, the Indian English female neural voice, in the server's own AWS
 * account (the instance role signs the call; no key to keep). Off unless TTS_ENABLED=true. The words are cleaned of
 * WhatsApp formatting, emoji and links first, so the voice says what a person would.
 */
@Injectable()
export class TextToSpeechService {
  private readonly logger = new Logger(TextToSpeechService.name);
  private client: PollyClient | null = null;

  constructor(@Optional() private readonly config?: ConfigService) {}

  private get(key: string): string {
    return (this.config?.get<string>(key) ?? '').trim();
  }

  available(): boolean {
    return this.get('TTS_ENABLED').toLowerCase() === 'true';
  }

  voice(): string {
    return this.get('TTS_VOICE') || 'Kajal';
  }

  costMicros(characters: number): number {
    return characters * MICROS_PER_CHARACTER;
  }

  private polly(): PollyClient {
    this.client ??= new PollyClient({ region: this.get('TTS_REGION') || this.get('AWS_REGION') || 'ap-south-1' });
    return this.client;
  }

  async speak(text: string, signal?: AbortSignal): Promise<Speech | null> {
    const words = spokenText(text);
    const language = spokenLanguage(words);
    if (!words || !language) return null;
    const out = await this.polly().send(
      new SynthesizeSpeechCommand({ Text: words, VoiceId: this.voice() as never, Engine: 'neural', LanguageCode: language, OutputFormat: 'ogg_opus', SampleRate: '48000' }),
      signal ? { abortSignal: signal } : {},
    );
    const bytes = await out.AudioStream?.transformToByteArray();
    if (!bytes?.length) {
      this.logger.warn('Polly returned no audio');
      return null;
    }
    return { audio: Buffer.from(bytes), mimeType: 'audio/ogg', characters: words.length };
  }
}

/**
 * The language the voice is told to read in. Hindi needs saying: read as English, its numbers come out wrong or not at
 * all. Null for words in a script the voice cannot read (Tamil and others), which it would silently skip, leaving a
 * few numbers on their own: such a reply stays written only.
 */
export function spokenLanguage(words: string): 'en-IN' | 'hi-IN' | null {
  if (/(?![\p{Script=Latin}\p{Script=Devanagari}])\p{L}/u.test(words)) return null;
  return /\p{Script=Devanagari}/u.test(words) ? 'hi-IN' : 'en-IN';
}

/** What a reply sounds like read aloud: no *bold*, emoji, links or "#12" codes, and a long one cut at a sentence. */
export function spokenText(text: string): string {
  let words = text
    .replace(/https?:\/\/\S+/g, '')
    .replace(/[*_~`]+/g, '')
    .replace(/\p{Extended_Pictographic}|️|‍/gu, '')
    .replace(/₹\s?/g, 'rupees ')
    .replace(/^\s*[•·\-–]\s*/gm, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s*\n\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .replace(/(,\s*){2,}/g, ', ')
    .trim();
  if (words.length > MAX_SPOKEN) {
    const cut = words.lastIndexOf('. ', MAX_SPOKEN);
    words = `${words.slice(0, cut > MAX_SPOKEN / 2 ? cut + 1 : MAX_SPOKEN).trim()} The full details are in the message.`;
  }
  return words;
}
