/**
 * Measures how well the photo reader reads real papers, and compares models on the same ones. Put the photos in a folder,
 * each paper with a file ending .expected.json that says what is on it (see reading-eval.ts, ExpectedReading). A paper of
 * several pages has one such file and its photos numbered:
 *
 *   notes/001.jpg
 *   notes/001.expected.json   { "kind": "PURCHASE_ORDER", "lines": [ { "names": ["Parle-G 100g"], "quantity": 20, "rate": 5 } ] }
 *   notes/bill-1.jpg, notes/bill-2.jpg
 *   notes/bill.expected.json
 *
 * Keep the folder outside the repository, as the papers are somebody's own, and give its full path:
 *
 *   npm run ai:eval:reading --workspace=api -- /data/long --made-up-bill      draws a bill of four pages and 80 lines there; sends nothing
 *   npm run ai:eval:reading --workspace=api -- /data/notes --dry-run          lists the papers; sends nothing
 *   npm run ai:eval:reading --workspace=api -- /data/notes
 *   npm run ai:eval:reading --workspace=api -- /data/notes --model in.moonshotai.kimi-k3,in.moonshotai.kimi-k3.1 --effort low,max
 *
 * With several models or efforts every pair reads every paper, and a table at the end shows them side by side. Whether an
 * effort does anything shows in the tokens out.
 *
 * This calls the real vision model with AWS or Anthropic credentials from apps/api/.env and costs money (about 6 US cents a
 * photo on Kimi K3, 8 on K3.1 by its price, 1 on Nova Pro, 10 to 15 on the best Claude model; several times that for a long
 * paper; a call that runs out of time is not counted). Nothing is saved anywhere, and the photos never leave your machine
 * except to the model provider. The prices are the app's own (AI_MODEL_PRICES included); a model without one is not called.
 */
import { config as loadEnv } from 'dotenv';
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { AnthropicProvider } from '../src/modules/agent-platform/ai/provider/anthropic.provider';
import { BedrockProvider } from '../src/modules/agent-platform/ai/provider/bedrock.provider';
import { BedrockConverseProvider } from '../src/modules/agent-platform/ai/provider/bedrock-converse.provider';
import { selectVisionProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.factory';
import { effortFrom } from '../src/modules/agent-platform/ai/provider/claude-messages';
import { callCostMicros, parseModelPrices, setModelPriceOverrides } from '../src/modules/agent-platform/ai/usage/model-cost';
import type { PreparedImage } from '../src/modules/agent-platform/reading/image-prep';
import { ReadingService } from '../src/modules/agent-platform/reading/reading.service';
import { addScores, comparison, papersIn, scoreReading, scoreUnread, summary, type EvalRun, type ExpectedReading } from '../src/modules/agent-platform/reading/reading-eval';
import { madeUpBill } from '../src/modules/agent-platform/reading/reading-eval-bill';

const IMAGE_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

async function drawBill(dir: string) {
  const bill = madeUpBill();
  mkdirSync(dir, { recursive: true });
  for (const [i, svg] of bill.pages.entries()) await sharp(Buffer.from(svg)).jpeg({ quality: 90 }).toFile(join(dir, `made-up-bill-${i + 1}.jpg`));
  writeFileSync(join(dir, 'made-up-bill.expected.json'), JSON.stringify(bill.expected, null, 1));
  console.log(`Drew ${bill.pages.length} pages with ${bill.expected.lines.length} lines in ${dir}. Look at them before you pay for a run: the words must be readable.`);
}

async function main() {
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  setModelPriceOverrides(parseModelPrices(process.env.AI_MODEL_PRICES));
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const list = (name: string) => (flag(name) ?? '').split(',').map((value) => value.trim()).filter(Boolean);
  const dir = args.find((a) => !a.startsWith('--') && a !== flag('--model') && a !== flag('--effort'));
  if (!dir) throw new Error('Give the folder with the photos and their .expected.json files.');
  if (args.includes('--made-up-bill')) return drawBill(dir);
  const dryRun = args.includes('--dry-run');
  const wrongEffort = list('--effort').find((effort) => !effortFrom(effort));
  if (wrongEffort) throw new Error(`There is no effort "${wrongEffort}": low, medium, high, xhigh or max.`);

  const papers = papersIn(readdirSync(dir));
  if (!papers.length) throw new Error(`No .jpg, .png or .webp photos in ${dir}`);

  const env = { get: (key: string) => process.env[key] } as unknown as ConfigService;
  const vision = selectVisionProvider(env, new AnthropicProvider(env), new BedrockProvider(env), new BedrockConverseProvider(env));
  const reader = new ReadingService(env, vision);
  const models = list('--model').length ? list('--model') : [reader.model() ?? 'none'];
  const efforts = list('--effort').length ? list('--effort') : [process.env.AI_READING_EFFORT?.trim() || ''];
  const pairs = models.flatMap((model) => efforts.map((effort) => ({ model, effort })));
  const use = ({ model, effort }: (typeof pairs)[number]) => {
    process.env.AI_READING_MODEL = model;
    process.env.AI_READING_EFFORT = effort;
  };
  const named = (effort: string) => effort || 'not set';

  console.log(`${papers.length} papers, ${papers.reduce((sum, paper) => sum + paper.pages.length, 0)} photos${dryRun ? '; dry run' : ''}`);
  for (const pair of pairs) console.log(`  with ${pair.model}, effort ${named(pair.effort)}`);
  if (dryRun) {
    for (const paper of papers) console.log(`  ${paper.name}: ${paper.pages.join(', ')}`);
    return;
  }
  // Everything that can be wrong without a call is found before the first one is paid for.
  for (const pair of pairs) {
    use(pair);
    if (!reader.available()) throw new Error(`Reading with ${pair.model} is not available: set AI_VISION_PROVIDER (kimi, nova, bedrock or anthropic) and its credentials, and use a model in the price table or in AI_MODEL_PRICES.`);
  }
  const ready: Array<{ name: string; expected: ExpectedReading; pages: PreparedImage[] }> = [];
  for (const paper of papers) {
    const expected = JSON.parse(readFileSync(join(dir, paper.expected), 'utf8')) as ExpectedReading;
    const pages = await reader.prepare(paper.pages.map((file) => ({ buffer: readFileSync(join(dir, file)), mimeType: IMAGE_TYPES[extname(file).toLowerCase()], name: file })));
    ready.push({ name: paper.name, expected, pages });
  }

  const runs: EvalRun[] = [];
  for (const pair of pairs) {
    use(pair);
    const run: EvalRun = { model: pair.model, effort: named(pair.effort), scores: [], notRead: 0, inputTokens: 0, outputTokens: 0, micros: 0, seconds: 0 };
    console.log(`\n${run.model}, effort ${run.effort}`);
    for (const paper of ready) {
      const used = { in: 0, out: 0, micros: 0 };
      const startedAt = Date.now();
      const outcome = await reader.read(paper.pages, '', {
        onUsage: (u) => {
          used.in += u.inputTokens + u.cacheReadTokens + u.cacheWrite5mTokens + u.cacheWrite1hTokens;
          used.out += u.outputTokens;
          used.micros += callCostMicros(u.model, u).micros;
        },
      });
      const seconds = (Date.now() - startedAt) / 1000;
      const score = outcome.ok ? scoreReading(paper.expected, outcome.parsed.reading) : scoreUnread(paper.expected);
      run.scores.push(score);
      if (!outcome.ok) run.notRead += 1;
      run.inputTokens += used.in;
      run.outputTokens += used.out;
      run.micros += used.micros;
      run.seconds += seconds;
      const figures = `${used.in} tokens in, ${used.out} out, ${Math.round(seconds)} s, $${(used.micros / 1_000_000).toFixed(3)}`;
      console.log(
        outcome.ok
          ? `${paper.name}: ${score.clearLinesFound}/${score.clearLines} lines found, ${score.clearLinesRight} right, ${score.extraLines} made up; ${figures}`
          : `${paper.name}: NOT READ (${outcome.reason}), ${score.clearLines} lines missed; ${figures}`,
      );
    }
    console.log('\n' + summary(addScores(run.scores)).join('\n'));
    runs.push(run);
  }
  console.log('\n' + comparison(runs).join('\n'));
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
