import { ConfigService } from '@nestjs/config';
import { SpeechToTextService } from './speech-to-text.service';
import { oggSeconds } from './transcribe-speech';

jest.mock('ogg-opus-decoder', () => ({
  OggOpusDecoder: class {
    ready = Promise.resolve();
    decodeFile = async () => ({ channelData: [new Float32Array([0, 1, -2])], samplesDecoded: 3 });
    free = () => undefined;
  },
}));

/** Just enough of an Ogg file: two page headers, the last one saying how many samples there are. */
function ogg(seconds: number): Buffer {
  const page = (position: bigint) => {
    const b = Buffer.alloc(27);
    b.write('OggS', 0, 'latin1');
    b.writeBigInt64LE(position, 6);
    return b;
  };
  return Buffer.concat([page(0n), page(BigInt(Math.round(seconds * 48_000)))]);
}

type Sent = { input: Record<string, unknown> & { AudioStream: AsyncIterable<{ AudioEvent: { AudioChunk: Buffer } }> } };

function setup(env: Record<string, string> = { SPEECH_TO_TEXT_PROVIDER: 'transcribe' }) {
  const sent: Sent[] = [];
  const audio: Buffer[] = [];
  const result = (Transcript: string, IsPartial = false) => ({ TranscriptEvent: { Transcript: { Results: [{ IsPartial, Alternatives: [{ Transcript }] }] } } });
  const send = jest.fn(async (command: Sent) => {
    sent.push(command);
    for await (const chunk of command.input.AudioStream) audio.push(chunk.AudioEvent.AudioChunk);
    return { TranscriptResultStream: [result('how much', true), result('How much rice?'), result('And sugar?')] };
  });
  class Fake extends SpeechToTextService {
    protected override transcribeClient() {
      return { send } as never;
    }
  }
  return { speech: new Fake(new ConfigService(env)), sent, audio, send };
}

describe('SpeechToTextService with Amazon Transcribe', () => {
  it('is on without a key, and off when nothing is set', () => {
    expect(setup().speech.available()).toBe(true);
    expect(setup({}).speech.available()).toBe(false);
    expect(setup({ SPEECH_TO_TEXT_API_KEY: 'k' }).speech.model()).toBe('whisper-1');
  });

  it('sends raw audio, lets Transcribe pick the language, and joins the finished parts', async () => {
    const t = setup();
    await expect(t.speech.transcribe(ogg(4), 'audio/ogg; codecs=opus')).resolves.toEqual({ text: 'How much rice? And sugar?', seconds: 4 });
    expect(t.sent[0].input).toMatchObject({ MediaEncoding: 'pcm', MediaSampleRateHertz: 48000, IdentifyLanguage: true, LanguageOptions: 'en-IN,hi-IN,ta-IN', PreferredLanguage: 'en-IN' });
    const pcm = Buffer.concat(t.audio);
    expect([pcm.readInt16LE(0), pcm.readInt16LE(2), pcm.readInt16LE(4)]).toEqual([0, 32767, -32767]);
  });

  it('names the language when only one is set', async () => {
    const t = setup({ SPEECH_TO_TEXT_PROVIDER: 'transcribe', SPEECH_TO_TEXT_LANGUAGES: 'ta-IN' });
    await t.speech.transcribe(ogg(2), 'audio/ogg');
    expect(t.sent[0].input).toMatchObject({ LanguageCode: 'ta-IN' });
    expect(t.sent[0].input.IdentifyLanguage).toBeUndefined();
  });

  it('does not send a note that is too long, or a file that is not a voice note', async () => {
    const t = setup();
    await expect(t.speech.transcribe(ogg(600), 'audio/ogg')).resolves.toEqual({ text: '', seconds: 600, unheard: true });
    await expect(t.speech.transcribe(Buffer.from('ID3 an mp3 file, not ogg at all'), 'audio/mpeg')).resolves.toEqual({ text: '', seconds: 0, unheard: true, unsupported: true });
    expect(t.send).not.toHaveBeenCalled();
  });

  it('charges at least 15 seconds at the Transcribe rate', () => {
    const t = setup();
    expect(t.speech.costMicros(3)).toBe(2_500);
    expect(t.speech.costMicros(60)).toBe(10_000);
  });

  it('reads the length from the last page', () => {
    expect(oggSeconds(ogg(7.5))).toBeCloseTo(7.5);
    expect(oggSeconds(Buffer.from('not audio'))).toBeNull();
  });
});
