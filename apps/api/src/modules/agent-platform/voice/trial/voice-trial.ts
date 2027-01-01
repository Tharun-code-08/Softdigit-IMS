import { StartStreamTranscriptionCommand, type TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import type { ConfigService } from '@nestjs/config';
import { SpeechToTextService, type Transcript } from '../speech-to-text.service';
import { oggOpusToPcm } from '../transcribe-speech';
import { SENTENCES, SETS, type Sentence, type SetCode } from './trial-sentences';
import { scoreSentence, type Score } from './voice-score';

/** Where the recordings lie, seen from the top of the repository. Git ignores it: voices of people never go into the repository. */
export const FOLDER = 'voice-recordings';
/** No run may spend more, whatever it is told. */
export const MOST_DOLLARS = 2;
/** A longer recording is not one sentence of the sheet. */
export const MOST_SECONDS = 30;
/** The service gives an account 25 recordings at once, and voice notes of live shops count with them. */
const AT_ONCE = 5;
/** After so many failures in a row a way is given up: AWS refuses it, and the fault is not in a recording. The other ways go on. */
const MOST_IN_A_ROW = 5;
/** oggOpusToPcm gives 48,000 samples a second, two bytes each. */
const BYTES_PER_SECOND = 96_000;

/** The ways a recording is heard. The sound stays inside AWS in all of them. */
export const WAYS = {
  A: 'as today: one language picked out of three',
  B: 'the language told beforehand',
  C: 'several languages in one recording',
} as const;
export type Way = keyof typeof WAYS;
const WAY_CODES = Object.keys(WAYS) as Way[];

type Sender = Pick<TranscribeStreamingClient, 'send'>;

/**
 * The speech service of the voice notes, with settings of its own: whatever stands in the environment, it is Amazon Transcribe.
 * So the trial hears as the shops are heard, and no recording goes to another service.
 */
export class TrialSpeech extends SpeechToTextService {
  constructor(private readonly way: Way, set: SetCode, private readonly sender: Sender) {
    const settings: Record<string, string> = { SPEECH_TO_TEXT_PROVIDER: 'transcribe', ...(way === 'B' ? { SPEECH_TO_TEXT_LANGUAGES: SETS[set].language } : {}) };
    super({ get: (key: string) => settings[key] } as unknown as ConfigService);
  }

  protected override transcribeClient(): Sender {
    if (this.way !== 'C') return this.sender;
    const send = (command: StartStreamTranscriptionCommand, options?: { abortSignal?: AbortSignal }) => {
      // One language picked out of several and several in one recording cannot be asked for together.
      const { IdentifyLanguage: _one, PreferredLanguage: _first, ...rest } = command.input;
      return this.sender.send(new StartStreamTranscriptionCommand({ ...rest, IdentifyMultipleLanguages: true }), options);
    };
    return { send } as unknown as Sender;
  }
}

/** How long the sound is that would be sent, or null when none can be read. Counted from the sound itself, which is what is paid for. */
export const secondsOf = (file: Buffer): Promise<number | null> =>
  oggOpusToPcm(file).then(
    (pcm) => pcm.length / BYTES_PER_SECOND,
    () => null,
  );

/** What was asked for on the command line. */
export function wishes(args: readonly string[]): { pay: boolean; most: number } {
  const wish = { pay: false, most: MOST_DOLLARS };
  for (const arg of args) {
    const most = Number(/^--most=(\d+(?:\.\d+)?)$/.exec(arg)?.[1]);
    if (arg === '--pay') wish.pay = true;
    else if (most > 0 && most <= MOST_DOLLARS) wish.most = most;
    else throw new Error(`"${arg}" is not taken. There is --pay, and --most=<dollars>, which is at most ${MOST_DOLLARS}.`);
  }
  return wish;
}

export type Recording = { file: string; person: string; sentence: Sentence; seconds: number };

const BY_ID = new Map(SENTENCES.map((s) => [s.id, s]));
/** A number for the person, never a name, and the sentence: "p1-ta-07.opus". */
const FILE = /^(p\d{1,2})-([a-z]{2}-\d{2})\.(?:opus|ogg)$/;

/** What would be sent and what it costs at most, and everything that is wrong with the files. With a problem nothing is sent. */
export function planOf(files: ReadonlyArray<{ file: string; seconds: number | null }>, price: (seconds: number) => number, most: number) {
  const recordings: Recording[] = [];
  const problems: string[] = [];
  const seen = new Set<string>();
  for (const { file, seconds } of files) {
    const [, person, id] = FILE.exec(file) ?? [];
    const sentence = BY_ID.get(id ?? '');
    const key = `${person}-${id}`;
    if (!person || !sentence) problems.push(`${file}: the name has to be like p1-ta-07.opus, with a sentence of the sheet`);
    else if (seen.has(key)) problems.push(`${file}: this person has this sentence twice`);
    else if (seconds === null) problems.push(`${file}: no sound could be read; it has to be a voice note as WhatsApp keeps it`);
    else if (seconds > MOST_SECONDS) problems.push(`${file}: ${Math.ceil(seconds)} seconds long, at most ${MOST_SECONDS} are taken`);
    else recordings.push({ file, person, sentence, seconds });
    seen.add(key);
  }
  const micros = recordings.reduce((sum, r) => sum + price(r.seconds) * WAY_CODES.length, 0);
  if (micros > most * 1_000_000) problems.push(`It could cost ${dollars(micros)}, and at most $${most.toFixed(2)} may be spent: take fewer recordings`);
  return { recordings, problems, micros };
}

/** The money of a run, in millionths of a dollar. It is taken out before a recording is sent, so no run can pass it. */
export class Purse {
  spent = 0;
  constructor(readonly most: number) {}

  take(micros: number): boolean {
    if (this.spent + micros > this.most) return false;
    this.spent += micros;
    return true;
  }
}

export type Result = {
  recording: Recording;
  way: Way;
  /** Seconds until the words were there. */
  waited: number;
  micros: number;
} & ({ heard: string; score: Score } | { failed: string });

const reasonOf = (error: unknown) => (error instanceof Error ? `${error.name}: ${error.message}` : String(error));

/** Sends every recording in every way, a few at once, and tells what was heard as soon as a recording is through. */
export async function hearAll(
  recordings: readonly Recording[],
  on: { hear: (recording: Recording, way: Way) => Promise<Transcript>; price: (seconds: number) => number; purse: Purse; tell: (line: string) => void; now?: () => number },
): Promise<Result[]> {
  const now = on.now ?? (() => performance.now());
  const results: Result[] = [];
  const waiting = [...recordings];
  const inARow: Record<Way, number> = { A: 0, B: 0, C: 0 };
  const one = async (recording: Recording, way: Way, micros: number): Promise<Result> => {
    const started = now();
    const told = { recording, way, micros };
    try {
      const { text, unheard } = await on.hear(recording, way);
      const waited = (now() - started) / 1_000;
      inARow[way] = 0;
      if (unheard) return { ...told, waited, failed: 'not sent: the speech service does not take this recording' };
      return { ...told, waited, heard: text, score: scoreSentence(recording.sentence, text) };
    } catch (error) {
      inARow[way] += 1;
      return { ...told, waited: (now() - started) / 1_000, failed: reasonOf(error) };
    }
  };
  const work = async () => {
    for (let recording = waiting.shift(); recording; recording = waiting.shift()) {
      const mine: Result[] = [];
      for (const way of WAY_CODES) {
        if (inARow[way] >= MOST_IN_A_ROW) continue;
        const micros = on.price(recording.seconds);
        if (!on.purse.take(micros)) break;
        mine.push(await one(recording, way, micros));
      }
      results.push(...mine);
      if (mine.length) on.tell(heardLines(recording, mine));
    }
  };
  await Promise.all(Array.from({ length: AT_ONCE }, work));
  return results;
}

/** The ways in which not every recording was sent, in words. */
export const notSent = (recordings: readonly Recording[], results: readonly Result[]): string[] =>
  WAY_CODES.map((way) => ({ way, left: recordings.length - results.filter((r) => r.way === way).length }))
    .filter(({ left }) => left > 0)
    .map(({ way, left }) => `Way ${way} was given up: ${left} of ${recordings.length} recordings were not sent in it.`);

/** What was said and what was heard, for the person who marks which sentences could be sent untouched. */
function heardLines(recording: Recording, results: readonly Result[]): string {
  const lines = results.map((r) => {
    if ('failed' in r) return `  ${r.way} failed  ${r.failed}`;
    return `  ${r.way} ${r.score.allRight ? 'right ' : 'wrong '}  ${r.heard || '(no words)'}${r.score.wrong.length ? `  [${r.score.wrong.join('; ')}]` : ''}`;
  });
  return [`${recording.person}-${recording.sentence.id}  ${recording.sentence.text}`, ...lines].join('\n');
}

export const dollars = (micros: number) => `$${(micros / 1_000_000).toFixed(2)}`;
const share = (part: number, whole: number) => (whole ? `${part}/${whole} ${Math.round((100 * part) / whole)}%` : '-');

/** One line for each language and way: what was right, how long it took and what it cost. */
export function tableOf(results: readonly Result[]): string[] {
  const rows = [['Language', 'Way', 'Recordings', 'Failed', 'Numbers', 'Products', 'People', 'Words', 'All right', 'Wait per second', 'Cost']];
  for (const set of Object.keys(SETS) as SetCode[]) {
    for (const way of WAY_CODES) {
      const all = results.filter((r) => r.recording.sentence.set === set && r.way === way);
      if (!all.length) continue;
      const heard = all.flatMap((r) => ('score' in r ? [r] : []));
      const sum = (of: (score: Score) => number) => heard.reduce((total, r) => total + of(r.score), 0);
      const words = sum((s) => s.words);
      const spoken = heard.reduce((total, r) => total + r.recording.seconds, 0);
      rows.push([
        SETS[set].name,
        way,
        String(all.length),
        String(all.length - heard.length),
        share(sum((s) => s.numbersRight), sum((s) => s.numbers)),
        share(sum((s) => s.productsRight), sum((s) => s.products)),
        share(sum((s) => s.partiesRight), sum((s) => s.parties)),
        share(Math.max(0, words - sum((s) => s.wordsWrong)), words),
        share(sum((s) => Number(s.allRight)), heard.length),
        spoken ? (heard.reduce((total, r) => total + r.waited, 0) / spoken).toFixed(2) : '-',
        `$${(all.reduce((total, r) => total + r.micros, 0) / 1_000_000).toFixed(3)}`,
      ]);
    }
  }
  const widths = rows[0]!.map((_, column) => Math.max(...rows.map((row) => row[column]!.length)));
  return rows.map((row) => row.map((cell, column) => cell.padEnd(widths[column]!)).join('  ').trimEnd());
}
