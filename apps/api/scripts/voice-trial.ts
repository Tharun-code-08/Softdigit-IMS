/**
 * Finds out how well speech is heard in a shop: sends recorded sentences through Amazon Transcribe in three ways and prints what
 * was heard, then one table with the mistakes, the waiting and the cost. How to record and how to read the table: docs/voice-trial.md.
 *
 *   npm run voice:trial --workspace=api                     says what would be sent and what it could cost, and sends nothing
 *   npm run voice:trial --workspace=api -- --pay            sends it
 *   npm run voice:trial --workspace=api -- --pay --most=1   and spends at most one dollar (never more than two)
 *
 * It reads the folder voice-recordings at the top of the repository, which git ignores, and writes no file.
 */
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { TranscribeStreamingClient } from '@aws-sdk/client-transcribe-streaming';
import { FOLDER, Purse, TrialSpeech, WAYS, dollars, hearAll, notSent, planOf, secondsOf, tableOf, wishes } from '../src/modules/agent-platform/voice/trial/voice-trial';

async function main() {
  const { pay, most } = wishes(process.argv.slice(2));
  const folder = join(__dirname, '../../..', FOLDER);
  const names = existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).filter((f) => f.isFile() && !f.name.startsWith('.')).map((f) => f.name).sort() : [];
  if (!names.length) throw new Error(`No recordings in ${folder}. See docs/voice-trial.md.`);

  const sounds = new Map(names.map((name) => [name, readFileSync(join(folder, name))]));
  const files: Array<{ file: string; seconds: number | null }> = [];
  for (const [file, sound] of sounds) files.push({ file, seconds: await secondsOf(sound) });

  // No second try: a recording that failed would be paid for twice.
  const sender = new TranscribeStreamingClient({ region: 'ap-south-1', maxAttempts: 1 });
  // Amazon counts whole seconds.
  const price = (seconds: number) => new TrialSpeech('A', 'en', sender).costMicros(Math.ceil(seconds));
  const plan = planOf(files, price, most);
  if (plan.problems.length) throw new Error(`Nothing was sent.\n${plan.problems.map((p) => `  ${p}`).join('\n')}`);

  const ways = Object.entries(WAYS).map(([way, what]) => `  ${way}: ${what}`);
  console.log(`${plan.recordings.length} recordings of ${new Set(plan.recordings.map((r) => r.person)).size} people through Amazon Transcribe, for at most ${dollars(plan.micros)}:\n${ways.join('\n')}\n`);
  if (!pay) throw new Error('Nothing was sent. This costs money: add --pay to send them.');

  const purse = new Purse(most * 1_000_000);
  const results = await hearAll(plan.recordings, {
    hear: (recording, way) => new TrialSpeech(way, recording.sentence.set, sender).transcribe(sounds.get(recording.file)!, 'audio/ogg'),
    price,
    purse,
    tell: (line) => console.log(`${line}\n`),
  });
  console.log(tableOf(results).join('\n'));
  console.log(`\nIt cost at most ${dollars(purse.spent)}.`);
  const left = notSent(plan.recordings, results);
  if (left.length) throw new Error(left.join('\n'));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
