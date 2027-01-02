/** Sound as Transcribe takes it: 16-bit samples of one channel. */
export type WavSound = { pcm: Buffer; sampleRate: number; seconds: number };

const PCM = 1;
/** The real format of an "extensible" file stands further on in its head. */
const EXTENSIBLE = 0xfffe;
const FORMAT_BYTES = 16;
const SUBFORMAT_AT = 24;
/** What Transcribe hears. */
const RATE = { min: 8_000, max: 48_000 };

const idAt = (file: Buffer, at: number) => file.toString('latin1', at, at + 4);

/**
 * How many bytes of sound there are. The length in the head is what the recorder thought when it began, and may be 0 or far too
 * much when it was cut off: it is taken only when the file ends there or another part begins. Otherwise it is all that came.
 */
function soundBytes(file: Buffer, at: number, said: number): number {
  const rest = file.length - at;
  const next = at + said + (said % 2);
  const fits = said > 0 && said <= rest && (next >= file.length || /^[\x20-\x7e]{4}$/.test(idAt(file, next)));
  return fits ? said : rest;
}

/**
 * The sound of a WAV file with 16-bit PCM: of two channels the first, which a phone fills as well as the second. Null for anything
 * else, whatever its name says.
 */
export function readWav(file: Buffer): WavSound | null {
  if (file.length < 12 || idAt(file, 0) !== 'RIFF' || idAt(file, 8) !== 'WAVE') return null;
  let format: { channels: number; sampleRate: number } | null = null;
  for (let at = 12; at + 8 <= file.length; ) {
    const id = idAt(file, at);
    const size = file.readUInt32LE(at + 4);
    const from = at + 8;
    if (id === 'data') return format ? soundOf(file.subarray(from, from + soundBytes(file, from, size)), format) : null;
    if (id === 'fmt ') {
      if (size < FORMAT_BYTES || from + size > file.length) return null;
      const named = file.readUInt16LE(from);
      const kind = named === EXTENSIBLE && size >= SUBFORMAT_AT + 2 ? file.readUInt16LE(from + SUBFORMAT_AT) : named;
      const channels = file.readUInt16LE(from + 2);
      const sampleRate = file.readUInt32LE(from + 4);
      const bits = file.readUInt16LE(from + 14);
      if (kind !== PCM || bits !== 16 || channels < 1 || channels > 2 || sampleRate < RATE.min || sampleRate > RATE.max) return null;
      format = { channels, sampleRate };
    }
    // A part of odd length is followed by one empty byte.
    at = from + size + (size % 2);
  }
  return null;
}

function soundOf(data: Buffer, { channels, sampleRate }: { channels: number; sampleRate: number }): WavSound | null {
  const step = channels * 2;
  const samples = Math.floor(data.length / step);
  if (!samples) return null;
  let pcm = data.subarray(0, samples * 2);
  if (channels > 1) {
    pcm = Buffer.alloc(samples * 2);
    for (let i = 0; i < samples; i += 1) data.copy(pcm, i * 2, i * step, i * step + 2);
  }
  return { pcm, sampleRate, seconds: samples / sampleRate };
}
