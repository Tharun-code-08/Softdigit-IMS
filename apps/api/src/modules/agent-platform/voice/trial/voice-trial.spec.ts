import { SENTENCES } from './trial-sentences';
import { MOST_DOLLARS, MOST_SECONDS, Purse, TrialSpeech, hearAll, notSent, planOf, secondsOf, tableOf, wishes, type Recording, type Way } from './voice-trial';

// Two seconds of silence, or nothing for a file that begins with 0.
jest.mock('ogg-opus-decoder', () => ({
  OggOpusDecoder: class {
    ready = Promise.resolve();
    decodeFile = async (file: Uint8Array) => (file[0] === 0 ? { channelData: [], samplesDecoded: 0 } : { channelData: [new Float32Array(96_000)], samplesDecoded: 96_000 });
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
  return Buffer.concat([page(0n), page(BigInt(seconds * 48_000))]);
}

const recording = (id: string, seconds = 5, person = 'p1'): Recording => ({ file: `${person}-${id}.opus`, person, sentence: SENTENCES.find((s) => s.id === id)!, seconds });
const PRICE = 3_000;
const price = () => PRICE;

describe('the ways a recording is heard', () => {
  async function sent(way: Way) {
    const send = jest.fn(async (_command: { input: Record<string, unknown> }) => ({ TranscriptResultStream: [{ TranscriptEvent: { Transcript: { Results: [{ Alternatives: [{ Transcript: 'heard' }] }] } } }] }));
    const answer = await new TrialSpeech(way, 'mt', { send } as never).transcribe(ogg(2), 'audio/ogg');
    expect(answer).toEqual({ text: 'heard', seconds: 2 });
    expect(send).toHaveBeenCalledTimes(1);
    return send.mock.calls[0]![0].input;
  }

  it('A lets the service pick one language, as voice notes do today', async () => {
    const input = await sent('A');
    expect(input).toMatchObject({ MediaEncoding: 'pcm', IdentifyLanguage: true, LanguageOptions: 'en-IN,hi-IN,ta-IN', PreferredLanguage: 'en-IN' });
    expect(input.IdentifyMultipleLanguages).toBeUndefined();
  });

  it('B tells the language of the reader', async () => {
    const input = await sent('B');
    expect(input).toMatchObject({ LanguageCode: 'ta-IN' });
    expect(input.IdentifyLanguage).toBeUndefined();
  });

  it('C asks for several languages, without the two settings that go with one', async () => {
    const input = await sent('C');
    expect(input).toMatchObject({ MediaEncoding: 'pcm', MediaSampleRateHertz: 48_000, IdentifyMultipleLanguages: true, LanguageOptions: 'en-IN,hi-IN,ta-IN' });
    expect(Object.keys(input)).not.toEqual(expect.arrayContaining(['IdentifyLanguage']));
    expect(Object.keys(input)).not.toEqual(expect.arrayContaining(['PreferredLanguage']));
  });

  it('stays with Amazon whatever the environment says', () => {
    const before = { ...process.env };
    Object.assign(process.env, { SPEECH_TO_TEXT_PROVIDER: '', SPEECH_TO_TEXT_API_KEY: 'k', SPEECH_TO_TEXT_MICROS_PER_MINUTE: '0' });
    try {
      const speech = new TrialSpeech('A', 'en', {} as never);
      expect([speech.model(), speech.costMicros(4)]).toEqual(['amazon-transcribe', 2_500]);
    } finally {
      process.env = before;
    }
  });

  it('measures the sound itself', async () => {
    await expect(secondsOf(ogg(7))).resolves.toBe(2);
    await expect(secondsOf(Buffer.alloc(40))).resolves.toBeNull();
  });
});

describe('what may be sent', () => {
  it('sends nothing unless it is told to pay, and never more than the limit', () => {
    expect(wishes([])).toEqual({ pay: false, most: MOST_DOLLARS });
    expect(wishes(['--pay', '--most=0.5'])).toEqual({ pay: true, most: 0.5 });
    for (const wrong of [`--most=${MOST_DOLLARS + 0.01}`, '--most=0', '--most=-1', '--most=', '--most=1e9', '--payy', 'p1-ta-07.opus']) expect(() => wishes([wrong])).toThrow('is not taken');
  });

  it('reads the person and the sentence from the name', () => {
    const plan = planOf([{ file: 'p1-ta-07.opus', seconds: 5 }, { file: 'p12-mh-06.ogg', seconds: 5 }], price, 2);
    expect(plan.problems).toEqual([]);
    expect(plan.recordings.map((r) => [r.person, r.sentence.id])).toEqual([['p1', 'ta-07'], ['p12', 'mh-06']]);
    expect(plan.micros).toBe(6 * PRICE);
  });

  it.each([
    ['a name of a person', 'Ravi-ta-07.opus', 5, 'the name has to be like'],
    ['a sentence that is not on the sheet', 'p1-mt-06.opus', 5, 'the name has to be like'],
    ['another kind of file', 'p1-ta-07.mp3', 5, 'the name has to be like'],
    ['the same sentence twice', 'p1-ta-01.ogg', 5, 'twice'],
    ['a file without sound', 'p1-ta-07.opus', null, 'no sound'],
    ['a long recording', 'p1-ta-07.opus', MOST_SECONDS + 1, '31 seconds long'],
  ])('refuses %s', (_what, file, seconds, problem) => {
    const plan = planOf([{ file: 'p1-ta-01.opus', seconds: 5 }, { file, seconds }], price, 2);
    expect(plan.problems).toEqual([expect.stringContaining(`${file}: `)]);
    expect(plan.problems[0]).toContain(problem);
  });

  it('refuses a plan that could cost more than it may', () => {
    const files = ['p1-ta-01.opus', 'p1-ta-02.opus'].map((file) => ({ file, seconds: 5 }));
    expect(planOf(files, price, (6 * PRICE) / 1_000_000).problems).toEqual([]);
    expect(planOf(files, price, (6 * PRICE - 1) / 1_000_000).problems).toEqual([expect.stringContaining('It could cost')]);
  });
});

describe('a run', () => {
  const many = Array.from({ length: 12 }, (_, i) => recording(`ta-${String(i + 1).padStart(2, '0')}`));
  const quiet = () => undefined;

  it('hears every recording in every way, five at once', async () => {
    let open = 0;
    let most = 0;
    const hear = jest.fn(async (r: Recording) => {
      most = Math.max(most, (open += 1));
      await new Promise((done) => setTimeout(done, 1));
      open -= 1;
      return { text: r.sentence.text, seconds: r.seconds };
    });
    const purse = new Purse(2_000_000);
    const results = await hearAll(many, { hear, price, purse, tell: quiet });
    expect([results.length, most, purse.spent]).toEqual([36, 5, 36 * PRICE]);
    expect(results.every((r) => 'score' in r && r.score.allRight)).toBe(true);
  });

  it('stops before the money is passed, also with several under way', async () => {
    const hear = jest.fn(async () => ({ text: '', seconds: 5 }));
    const purse = new Purse(7 * PRICE + 1);
    const results = await hearAll(many, { hear, price, purse, tell: quiet });
    expect([hear.mock.calls.length, results.length, purse.spent]).toEqual([7, 7, 7 * PRICE]);
  });

  it('gives up when the service keeps failing', async () => {
    const hear = jest.fn(async () => Promise.reject(new Error('no access')));
    const results = await hearAll(many, { hear, price, purse: new Purse(2_000_000), tell: quiet });
    // Five failures in each way, and at most four more that were already under way.
    expect(hear.mock.calls.length).toBeLessThan(3 * 10);
    expect(results.every((r) => 'failed' in r && r.failed === 'Error: no access')).toBe(true);
    expect(notSent(many, results)).toHaveLength(3);
  });

  it('goes on with the other ways when AWS refuses one', async () => {
    const hear = jest.fn(async (r: Recording, way: Way) => {
      if (way === 'C') throw new Error('refused');
      return { text: r.sentence.text, seconds: r.seconds };
    });
    const results = await hearAll(many, { hear, price, purse: new Purse(2_000_000), tell: quiet });
    const heard = (way: Way) => results.filter((r) => r.way === way && 'score' in r).length;
    expect([heard('A'), heard('B'), heard('C')]).toEqual([12, 12, 0]);
    expect(results.filter((r) => r.way === 'C').length).toBeLessThan(10);
    expect(notSent(many, results)).toEqual([expect.stringContaining('Way C was given up')]);
  });

  it('is not ended by a failure now and then', async () => {
    let calls = 0;
    const hear = async (r: Recording) => {
      if ((calls += 1) % 4 === 0) throw new Error('broken line');
      return { text: r.sentence.text, seconds: r.seconds };
    };
    const results = await hearAll(many, { hear, price, purse: new Purse(2_000_000), tell: quiet });
    expect([results.length, results.filter((r) => 'failed' in r).length]).toEqual([36, 9]);
    expect(notSent(many, results)).toEqual([]);
  });

  it('tells what was heard, and gives one table with mistakes, time and cost', async () => {
    const told: string[] = [];
    let clock = 0;
    const hear = async (r: Recording, way: Way) => {
      if (way === 'C') throw new Error('broken');
      return { text: way === 'A' ? r.sentence.text : '', seconds: r.seconds };
    };
    const results = await hearAll([recording('ta-21')], { hear, price, purse: new Purse(2_000_000), tell: (line) => told.push(line), now: () => (clock += 500) });
    expect(told).toHaveLength(1);
    expect(told[0]!.split('\n').map((line) => line.trim())).toEqual([
      'p1-ta-21  15 மூட்டை சர்க்கரை அனுப்பு, 50 இல்ல.',
      'A right   15 மூட்டை சர்க்கரை அனுப்பு, 50 இல்ல.',
      'B wrong   (no words)  [numbers 0 of 2; சர்க்கரை not found]',
      'C failed  Error: broken',
    ]);
    const rows = tableOf(results).map((line) => line.split(/\s{2,}/));
    expect(rows).toEqual([
      ['Language', 'Way', 'Recordings', 'Failed', 'Numbers', 'Products', 'People', 'Words', 'All right', 'Wait per second', 'Cost'],
      ['Tamil', 'A', '1', '0', '2/2 100%', '1/1 100%', '-', '4/4 100%', '1/1 100%', '0.10', '$0.003'],
      // Nothing heard is all wrong, and not left out.
      ['Tamil', 'B', '1', '0', '0/2 0%', '0/1 0%', '-', '0/4 0%', '0/1 0%', '0.10', '$0.003'],
      ['Tamil', 'C', '1', '1', '-', '-', '-', '-', '-', '-', '$0.003'],
    ]);
  });

  it('does not count a recording the service did not take as heard', async () => {
    const hear = async () => ({ text: '', seconds: 0, unheard: true });
    const results = await hearAll([recording('ta-21')], { hear, price, purse: new Purse(2_000_000), tell: quiet });
    expect(results.every((r) => 'failed' in r)).toBe(true);
  });
});
