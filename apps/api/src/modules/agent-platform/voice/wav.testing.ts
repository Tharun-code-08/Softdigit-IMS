/** A WAV file for tests: one sample value for each entry of `samples` and channel, and the head as a recorder writes it. */
export function wavFile(input: { seconds?: number; sampleRate?: number; channels?: number; bits?: number; format?: number; samples?: number[]; saidBytes?: number; before?: Buffer; after?: Buffer } = {}): Buffer {
  const { sampleRate = 16_000, channels = 1, bits = 16, format = 1 } = input;
  const samples = input.samples ?? new Array<number>(Math.round((input.seconds ?? 1) * sampleRate)).fill(0);
  const data = Buffer.alloc(samples.length * channels * 2);
  // The second channel holds the same sound turned over, so that a mix of the two is noticed.
  samples.forEach((value, i) => {
    for (let c = 0; c < channels; c += 1) data.writeInt16LE(c ? -value : value, (i * channels + c) * 2);
  });
  const head = Buffer.alloc(24);
  head.write('fmt ', 0, 'latin1');
  head.writeUInt32LE(16, 4);
  head.writeUInt16LE(format, 8);
  head.writeUInt16LE(channels, 10);
  head.writeUInt32LE(sampleRate, 12);
  head.writeUInt32LE((sampleRate * channels * bits) / 8, 16);
  head.writeUInt16LE((channels * bits) / 8, 20);
  head.writeUInt16LE(bits, 22);
  const dataHead = Buffer.alloc(8);
  dataHead.write('data', 0, 'latin1');
  dataHead.writeUInt32LE(input.saidBytes ?? data.length, 4);
  const body = Buffer.concat([Buffer.from('WAVE', 'latin1'), head, input.before ?? Buffer.alloc(0), dataHead, data, input.after ?? Buffer.alloc(0)]);
  const riff = Buffer.alloc(8);
  riff.write('RIFF', 0, 'latin1');
  riff.writeUInt32LE(body.length, 4);
  return Buffer.concat([riff, body]);
}
