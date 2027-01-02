/**
 * Scores the Web AI chat on the golden questions (src/modules/agent-platform/ai/golden), against the real model, with the
 * tools answering from fixed made-up data, so every figure in a reply can be checked exactly.
 *
 *   npm run ai:eval:chat --workspace=api
 *   npm run ai:eval:chat --workspace=api -- --model <id> --case dues-overdue --runs 3 --dry-run
 *   npm run ai:eval:chat --workspace=api -- --provider bedrock --model anthropic.claude-sonnet-5-5 --runs 3
 *
 * --provider says how the model is reached: openai (the OpenAI-compatible endpoint in AI_BASE_URL, as DeepSeek is; the
 * default), bedrock (Claude through Bedrock's Messages endpoint, with the server's AWS role), converse (a model with tools
 * through Bedrock's Converse API, which needs only bedrock:InvokeModel; AWS_BEARER_TOKEN_BEDROCK is set from AI_API_KEY
 * when it is not already set, so the Bedrock API key the chat uses signs the call) or anthropic (direct). The model is called
 * on its own, with no backup model behind it, so a score is that model's.
 *
 * It uses the chat provider from apps/api/.env (AI_PROVIDER, AI_MODEL, AI_API_KEY ...), calls it for real and costs money
 * (about 15 questions, each a few thousand tokens); --dry-run lists the cases and sends nothing. Nothing is saved, and no
 * company data is read: the tools never touch the database. Exit code 1 when any case fails. --show prints, for a case that
 * fails, the tools it called and what it said (made-up data only), to tell a model fault from a case that is too strict.
 * --most 1 asks no further question once the model has cost that many dollars (by AI_MODEL_PRICES); --report <file> writes the cost down.
 * `npm run test:aws -- --examples` runs all of them on the test machine, with both.
 */
import { config as loadEnv } from 'dotenv';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ConfigService } from '@nestjs/config';
import type { AiProvider } from '../src/modules/agent-platform/ai/provider/ai-provider.interface';
import { BedrockToolsProvider } from '../src/modules/agent-platform/ai/provider/bedrock-tools.provider';
import { BedrockProvider } from '../src/modules/agent-platform/ai/provider/bedrock.provider';
import { AnthropicProvider } from '../src/modules/agent-platform/ai/provider/anthropic.provider';
import { DeepSeekProvider } from '../src/modules/agent-platform/ai/provider/deepseek.provider';
import { GOLDEN_CASES } from '../src/modules/agent-platform/ai/golden/golden-cases';
import { CONTEXT_CASES } from '../src/modules/agent-platform/ai/golden/context-cases';
import { WHATSAPP_CASES } from '../src/modules/agent-platform/ai/golden/whatsapp-cases';
import { CUSTOMER_CASES } from '../src/modules/agent-platform/ai/golden/customer-cases';
import { LANGUAGE_CASES } from '../src/modules/agent-platform/ai/golden/language-cases';
import { PHONE_CASES } from '../src/modules/agent-platform/ai/golden/phone-cases';
import { runGoldenCase, scoreGolden } from '../src/modules/agent-platform/ai/golden/golden-runner';
import { exactCostCents, isPriced, parseModelPrices, setModelPriceOverrides } from '../src/modules/agent-platform/ai/usage/model-cost';

async function main() {
  loadEnv({ path: join(__dirname, '..', '.env'), quiet: true });
  const args = process.argv.slice(2);
  const flag = (name: string) => (args.indexOf(name) >= 0 ? args[args.indexOf(name) + 1] : undefined);
  const dryRun = args.includes('--dry-run');
  const only = flag('--case');
  const show = args.includes('--show');
  const runs = Math.max(1, Number(flag('--runs') ?? 1));
  const wanted = only ? only.split(',') : null;
  // --channel whatsapp: the web questions that make sense without a page, then the WhatsApp ones, under the WhatsApp prompt.
  const channel = flag('--channel') === 'whatsapp' ? 'whatsapp' : 'web';
  // --set customer: only the questions written the way shopkeepers type (customer-cases.ts). --set language: Tamil and Hindi, on
  // either channel (language-cases.ts). --set phone: where things are in the phone app (phone-cases.ts).
  const sets: Record<string, typeof GOLDEN_CASES> = { customer: CUSTOMER_CASES, language: LANGUAGE_CASES, phone: PHONE_CASES };
  const pool = sets[flag('--set') ?? ''] ?? (channel === 'whatsapp' ? [...GOLDEN_CASES.filter((c) => !c.page && !c.appOnly), ...CONTEXT_CASES, ...WHATSAPP_CASES] : [...GOLDEN_CASES, ...CONTEXT_CASES, ...PHONE_CASES]);
  const cases = pool.filter((c) => !wanted || wanted.includes(c.id));
  if (!cases.length) throw new Error(`No case "${only}". Cases: ${pool.map((c) => c.id).join(', ')}`);
  if (dryRun) {
    for (const c of cases) console.log(`${c.id.padEnd(24)} ${c.area.padEnd(9)} ${c.question}`);
    return;
  }
  if (flag('--model')) process.env.AI_MODEL = flag('--model');
  const config = { get: (key: string) => process.env[key] } as unknown as ConfigService;
  const how = flag('--provider') ?? 'openai';
  if (how === 'converse' && !process.env.AWS_BEARER_TOKEN_BEDROCK && process.env.AI_API_KEY) process.env.AWS_BEARER_TOKEN_BEDROCK = process.env.AI_API_KEY;
  const providers: Record<string, AiProvider> = { openai: new DeepSeekProvider(config), bedrock: new BedrockProvider(config), converse: new BedrockToolsProvider(config), anthropic: new AnthropicProvider(config) };
  const provider = providers[how];
  if (!provider) throw new Error(`--provider is openai, bedrock, converse or anthropic, not "${how}"`);
  if (!provider.isConfigured()) throw new Error('The chat provider has no key in apps/api/.env.');
  const model = process.env.AI_MODEL ?? '';
  setModelPriceOverrides(parseModelPrices(process.env.AI_MODEL_PRICES));
  const most = flag('--most') === undefined ? Infinity : Number(flag('--most'));
  if (!(most > 0)) throw new Error('--most is a number of dollars.');
  if (most < Infinity && !isPriced(model)) throw new Error(`There is no price for ${model}, so --most cannot be held. Set AI_MODEL_PRICES.`);
  const dollars = () => exactCostCents(model, inTok, outTok) / 100;
  const report = () => flag('--report') && writeFileSync(flag('--report')!, `${JSON.stringify({ dollars: dollars() })}\n`);
  console.log(`Model ${model} via ${how}, ${cases.length} cases x ${runs}\n`);
  let inTok = 0;
  let outTok = 0;
  let ms = 0;

  let passed = 0;
  let total = 0;
  const byArea: Record<string, [number, number]> = {};
  const askedAgain: Record<string, number> = {};
  let isCut = false;
  for (const c of cases) {
    for (let i = 0; i < runs; i++) {
      if (dollars() >= most) {
        isCut = true;
        break;
      }
      let score;
      let ran;
      try {
        ran = await runGoldenCase(provider, model, c, undefined, channel);
        score = scoreGolden(c, ran);
        inTok += ran.usage.inputTokens;
        outTok += ran.usage.outputTokens;
        ms += ran.ms;
        for (const why of ran.askedAgain ?? []) askedAgain[why] = (askedAgain[why] ?? 0) + 1;
      } catch (err) {
        score = { id: c.id, pass: false, failures: [`the call failed: ${err instanceof Error ? err.message : String(err)}`] };
      }
      report();
      total++;
      byArea[c.area] ??= [0, 0];
      byArea[c.area]![1]++;
      if (score.pass) {
        passed++;
        byArea[c.area]![0]++;
      }
      console.log(`${score.pass ? 'PASS' : 'FAIL'}  ${c.id}${score.failures.map((f) => `\n        - ${f}`).join('')}`);
      if (show && !score.pass && ran) {
        console.log(`        calls: ${ran.calls.map((x) => `${x.name}(${JSON.stringify(x.input)})`).join(' -> ') || '(none)'}`);
        console.log(`        said:  ${ran.text.replace(/\s+/g, ' ').slice(0, 600)}`);
      }
    }
  }
  if (isCut) console.log(`\nSTOPPED at $${dollars().toFixed(2)}: ${cases.length * runs - total} of ${cases.length * runs} were not asked.`);
  console.log(`\n${passed}/${total} passed (${Math.round((passed / total) * 100)}%)`);
  console.log(`  tokens in/out ${inTok}/${outTok}, about $${dollars().toFixed(3)}, ${(ms / total / 1000).toFixed(1)}s per question`);
  for (const [area, [ok, all]] of Object.entries(byArea)) console.log(`  ${area.padEnd(10)} ${ok}/${all}`);
  for (const [why, times] of Object.entries(askedAgain)) console.log(`  asked once more (${why}) ${times} of ${total}`);
  if (passed < total || isCut) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
