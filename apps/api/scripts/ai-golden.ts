/**
 * Scores the Web AI chat on the golden questions (src/modules/agent-platform/ai/golden), against the real model, with the
 * tools answering from fixed made-up data, so every figure in a reply can be checked exactly.
 *
 *   npm run ai:eval:chat --workspace=api
 *   npm run ai:eval:chat --workspace=api -- --model <id> --case dues-overdue --runs 3 --dry-run
 *
 * It uses the chat provider from apps/api/.env (AI_PROVIDER, AI_MODEL, AI_API_KEY ...), calls it for real and costs money
 * (about 15 questions, each a few thousand tokens); --dry-run lists the cases and sends nothing. Nothing is saved, and no
 * company data is read: the tools never touch the database. Exit code 1 when any case fails.
 */
import { config as loadEnv } from 'dotenv';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import { selectAiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.factory';
import { AnthropicProvider } from '../src/modules/agent-platform/ai/provider/anthropic.provider';
import { DeepSeekProvider } from '../src/modules/agent-platform/ai/provider/deepseek.provider';
import { GOLDEN_CASES } from '../src/modules/agent-platform/ai/golden/golden-cases';
import { runGoldenCase, scoreGolden } from '../src/modules/agent-platform/ai/golden/golden-runner';

async function main() {
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const args = process.argv.slice(2);
  const flag = (name: string) => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
  const dryRun = args.includes('--dry-run');
  const only = flag('--case');
  const runs = Math.max(1, Number(flag('--runs') ?? 1));
  const cases = GOLDEN_CASES.filter((c) => !only || c.id === only);
  if (!cases.length) throw new Error(`No case "${only}". Cases: ${GOLDEN_CASES.map((c) => c.id).join(', ')}`);
  if (dryRun) {
    for (const c of cases) console.log(`${c.id.padEnd(24)} ${c.area.padEnd(9)} ${c.question}`);
    return;
  }
  if (flag('--model')) process.env.AI_MODEL = flag('--model');
  const config = { get: (key: string) => process.env[key] } as unknown as ConfigService;
  const provider = selectAiProvider(config, new DeepSeekProvider(config), new AnthropicProvider(config));
  if (!provider.isConfigured()) throw new Error('The chat provider has no key in apps/api/.env.');
  const model = process.env.AI_MODEL ?? '';
  console.log(`Model ${model} via ${provider.name}, ${cases.length} cases x ${runs}\n`);

  let passed = 0;
  let total = 0;
  const byArea: Record<string, [number, number]> = {};
  for (const c of cases) {
    for (let i = 0; i < runs; i++) {
      let score;
      try {
        score = scoreGolden(c, await runGoldenCase(provider, model, c));
      } catch (err) {
        score = { id: c.id, pass: false, failures: [`the call failed: ${err instanceof Error ? err.message : String(err)}`] };
      }
      total++;
      byArea[c.area] ??= [0, 0];
      byArea[c.area]![1]++;
      if (score.pass) {
        passed++;
        byArea[c.area]![0]++;
      }
      console.log(`${score.pass ? 'PASS' : 'FAIL'}  ${c.id}${score.failures.map((f) => `\n        - ${f}`).join('')}`);
    }
  }
  console.log(`\n${passed}/${total} passed`);
  for (const [area, [ok, all]] of Object.entries(byArea)) console.log(`  ${area.padEnd(10)} ${ok}/${all}`);
  if (passed < total) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
