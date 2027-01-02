import { readWav } from './wav';
import { wavFile } from './wav.testing';

const valuesOf = (pcm: Buffer) => Array.from({ length: pcm.length / 2 }, (_, i) => pcm.readInt16LE(i * 2));
/** Another part of the file, as recorders write them before or after the sound. */
function part(id: string, bytes: number): Buffer {
  const head = Buffer.alloc(8 + bytes + (bytes % 2));
  head.write(id, 0, 'latin1');
  head.writeUInt32LE(bytes, 4);
  return head;
}

describe('a WAV file', () => {
  it.each([16_000, 44_100, 48_000])('is read at %i samples a second', (sampleRate) => {
    const sound = readWav(wavFile({ seconds: 2, sampleRate }))!;
    expect(sound.sampleRate).toBe(sampleRate);
    expect(sound.seconds).toBeCloseTo(2);
    expect(sound.pcm).toHaveLength(2 * sampleRate * 2);
  });

  it('gives the samples as they are, and of two channels the first', () => {
    const samples = [0, 1_000, -1_000, 32_767, -32_768 + 1];
    expect(valuesOf(readWav(wavFile({ samples }))!.pcm)).toEqual(samples);
    const two = readWav(wavFile({ samples, channels: 2 }))!;
    expect(valuesOf(two.pcm)).toEqual(samples);
    expect(two.seconds).toBeCloseTo(samples.length / 16_000);
  });

  it('is measured by the sound that came, not by a length in its head that cannot be true', () => {
    // Cut off while recording: the head says nothing, or as much as it can hold.
    for (const saidBytes of [0, 0xffffffff, 10_000_000]) expect(readWav(wavFile({ seconds: 3, saidBytes }))!.seconds).toBeCloseTo(3);
    // A head that says one second of forty.
    expect(readWav(wavFile({ seconds: 40, saidBytes: 32_000 }))!.seconds).toBeCloseTo(40);
  });

  it('leaves out other parts around the sound', () => {
    const sound = readWav(wavFile({ samples: [7, 8, 9], before: part('JUNK', 27), after: part('LIST', 12) }))!;
    expect(valuesOf(sound.pcm)).toEqual([7, 8, 9]);
  });

  it('may be cut in the middle of a sample', () => {
    const whole = wavFile({ samples: [1, 2, 3], channels: 2 });
    expect(valuesOf(readWav(whole.subarray(0, whole.length - 3))!.pcm)).toEqual([1, 2]);
  });

  it.each([
    ['an MP3 with the name of one', Buffer.concat([Buffer.from('ID3'), Buffer.alloc(400)])],
    ['a picture', Buffer.concat([Buffer.from('RIFF\0\0\0\0WEBP', 'latin1'), Buffer.alloc(100)])],
    ['nothing', Buffer.alloc(0)],
    ['only a head', wavFile({ samples: [] })],
    ['one that ends in its head', wavFile({ seconds: 1 }).subarray(0, 30)],
    ['8 bits', wavFile({ bits: 8 })],
    ['sound that is packed', wavFile({ format: 85 })],
    ['too few samples a second', wavFile({ sampleRate: 4_000 })],
    ['too many', wavFile({ seconds: 0.1, sampleRate: 96_000 })],
    ['eight channels', wavFile({ seconds: 0.1, channels: 8 })],
  ])('is refused when it is %s', (_what, file) => expect(readWav(file)).toBeNull());
});
