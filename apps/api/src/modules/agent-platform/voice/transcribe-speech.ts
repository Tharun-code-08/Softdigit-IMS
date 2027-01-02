import { StartStreamTranscriptionCommand, TranscribeStreamingClient, type AudioStream, type LanguageCode } from '@aws-sdk/client-transcribe-streaming';

/** Opus always decodes to 48 kHz, which Transcribe takes as it is. */
const SAMPLE_RATE = 48_000;
/** 100 ms of 16-bit mono audio per message, in whole samples. */
const chunkBytes = (sampleRate: number) => Math.floor(sampleRate / 10) * 2;

/**
 * How long an Ogg Opus file is, read from its last page's position, so a note that is too long is turned away without
 * decoding it. Null when the bytes are not Ogg.
 */
export function oggSeconds(audio: Buffer): number | null {
  if (audio.length < 27 || audio.toString('latin1', 0, 4) !== 'OggS') return null;
  const last = audio.lastIndexOf('OggS');
  if (last + 14 > audio.length) return null;
  const position = audio.readBigInt64LE(last + 6);
  return position > 0n ? Number(position) / SAMPLE_RATE : null;
}

/**
 * A WhatsApp voice note (Ogg Opus) as 16-bit mono PCM. Transcribe takes Opus as it is only when told the language;
 * to tell English, Hindi and Tamil apart it needs raw audio.
 */
export async function oggOpusToPcm(audio: Buffer): Promise<Buffer> {
  // Loaded on first use: the decoder is an ES module with its own WebAssembly, needed only for voice notes.
  const { OggOpusDecoder } = await import('ogg-opus-decoder');
  const decoder = new OggOpusDecoder();
  try {
    await decoder.ready;
    const { channelData, samplesDecoded } = await decoder.decodeFile(new Uint8Array(audio));
    const samples = channelData[0];
    if (!samples || !samplesDecoded) throw new Error('No sound could be read from the voice note');
    const pcm = Buffer.alloc(samplesDecoded * 2);
    for (let i = 0; i < samplesDecoded; i += 1) pcm.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i]!)) * 32_767), i * 2);
    return pcm;
  } finally {
    decoder.free();
  }
}

async function* chunks(pcm: Buffer, bytes: number): AsyncGenerator<AudioStream> {
  for (let at = 0; at < pcm.length; at += bytes) yield { AudioEvent: { AudioChunk: pcm.subarray(at, at + bytes) } };
}

/** Sends the audio to Amazon Transcribe, which picks the language among those given, and joins what it heard. */
export async function transcribePcm(client: Pick<TranscribeStreamingClient, 'send'>, pcm: Buffer, languages: string[], signal: AbortSignal, sampleRate = SAMPLE_RATE): Promise<string> {
  const language =
    languages.length > 1
      ? { IdentifyLanguage: true, LanguageOptions: languages.join(','), PreferredLanguage: languages[0] as LanguageCode }
      : { LanguageCode: languages[0] as LanguageCode };
  const out = await client.send(
    new StartStreamTranscriptionCommand({ MediaEncoding: 'pcm', MediaSampleRateHertz: sampleRate, AudioStream: chunks(pcm, chunkBytes(sampleRate)), ...language }),
    { abortSignal: signal },
  );
  const heard: string[] = [];
  for await (const event of out.TranscriptResultStream ?? []) {
    for (const result of event.TranscriptEvent?.Transcript?.Results ?? []) {
      const text = result.IsPartial ? '' : result.Alternatives?.[0]?.Transcript;
      if (text) heard.push(text);
    }
  }
  return heard.join(' ').trim();
}
