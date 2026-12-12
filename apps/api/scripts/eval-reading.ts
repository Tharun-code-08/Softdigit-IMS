/**
 * Measures how well the photo reader reads real notes. Put the photos in a folder, each with a file of the same name
 * ending .expected.json that says what is on the paper (see reading-eval.ts, ExpectedReading):
 *
 *   notes/001.jpg
 *   notes/001.expected.json   { "kind": "PURCHASE_ORDER", "lines": [ { "names": ["Parle-G 100g"], "quantity": 20, "rate": 5 } ] }
 *
 *   npm run ai:eval:reading --workspace=api -- notes
 *   npm run ai:eval:reading --workspace=api -- notes --model <id> --effort high --dry-run
 *
 * This calls the real vision model with AWS or Anthropic credentials from apps/api/.env and costs money (about 6 US cents a
 * photo on Kimi K3, 1 on Nova Pro, 10 to 15 on the best Claude model): --dry-run lists the cases and sends nothing. Nothing is saved anywhere, and the
 * photos never leave your machine except to the model provider.
 */
import { config as loadEnv } from 'dotenv';
import { readdirSync, readFileSync } from 'node:fs';
import { extname, join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { AnthropicProvider } from '../src/modules/agent-platform/ai/provider/anthropic.provider';
import { BedrockProvider } from '../src/modules/agent-platform/ai/provider/bedrock.provider';
import { BedrockConverseProvider } from '../src/modules/agent-platform/ai/provider/bedrock-converse.provider';
import { selectVisionProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.factory';
import { callCostMicros } from '../src/modules/agent-platform/ai/usage/model-cost';
import { ReadingService } from '../src/modules/agent-platform/reading/reading.service';
import { addScores, scoreReading, summary, type CaseScore, type ExpectedReading } from '../src/modules/agent-platform/reading/reading-eval';

const IMAGE_TYPES: Record<string, string> = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };

async function main() {
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const args = process.argv.slice(2);
  const flag = (name: string) => {
    const at = args.indexOf(name);
    return at >= 0 ? args[at + 1] : undefined;
  };
  const dir = args.find((a) => !a.startsWith('--') && a !== flag('--model') && a !== flag('--effort'));
  if (!dir) throw new Error('Give the folder with the photos and their .expected.json files.');
  const dryRun = args.includes('--dry-run');
  if (flag('--model')) process.env.AI_READING_MODEL = flag('--model');
  if (flag('--effort')) process.env.AI_READING_EFFORT = flag('--effort');

  const cases = readdirSync(dir)
    .filter((f) => IMAGE_TYPES[extname(f).toLowerCase()])
    .sort()
    .map((file) => ({ file, expectedPath: join(dir, file.slice(0, file.length - extname(file).length) + '.expected.json') }));
  if (!cases.length) throw new Error(`No .jpg, .png or .webp photos in ${dir}`);

  const env = { get: (key: string) => process.env[key] } as unknown as ConfigService;
  const vision = selectVisionProvider(env, new AnthropicProvider(env), new BedrockProvider(env), new BedrockConverseProvider(env));
  const reader = new ReadingService(env, vision);
  console.log(`${cases.length} photos; model ${reader.model() ?? 'none'}; effort ${process.env.AI_READING_EFFORT ?? 'high'}${dryRun ? '; dry run' : ''}`);
  if (dryRun) {
    for (const c of cases) console.log(`  ${c.file}`);
    return;
  }
  if (!reader.available()) throw new Error('Reading is not available: set AI_VISION_PROVIDER (kimi, nova, bedrock or anthropic) and its credentials, and use a model in the price table.');

  const scores: CaseScore[] = [];
  let micros = 0;
  for (const c of cases) {
    const expected = JSON.parse(readFileSync(c.expectedPath, 'utf8')) as ExpectedReading;
    const [image] = await reader.prepare([{ buffer: readFileSync(join(dir, c.file)), mimeType: IMAGE_TYPES[extname(c.file).toLowerCase()], name: c.file }]);
    let caseMicros = 0;
    const outcome = await reader.read([image], '', { onUsage: (u) => (caseMicros += callCostMicros(u.model, u).micros) });
    micros += caseMicros;
    if (!outcome.ok) {
      console.log(`${c.file}: NOT READ (${outcome.reason})`);
      continue;
    }
    const score = scoreReading(expected, outcome.parsed.reading);
    scores.push(score);
    console.log(`${c.file}: ${score.clearLinesRight}/${score.clearLines} clear lines right, ${score.extraLines} invented, $${(caseMicros / 1_000_000).toFixed(3)}`);
  }
  console.log('\n' + summary(addScores(scores)).join('\n'));
  console.log(`Cost: $${(micros / 1_000_000).toFixed(2)} for ${cases.length} photos`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
