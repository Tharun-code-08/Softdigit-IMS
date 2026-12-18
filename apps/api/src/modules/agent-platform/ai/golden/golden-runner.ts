import type { RequestUser } from '@/common/types/request-user';
import { IN_APP_FULL_PROMPT } from '../ai-orchestrator.service';
import type { AiProvider, AiToolCall } from '../provider/ai-provider.interface';
import { ReadToolsService } from '../tools/read/read-tools.service';
import { ReportReadToolsService } from '../tools/read/report-read-tools.service';
import { ToolRegistry } from '../tools/tool-registry';
import type { GoldenCase } from './golden-cases';

/** Everyone who can see every read tool. */
export const GOLDEN_USER = {
  id: 'golden-user',
  companyId: 'golden-company',
  permissions: ['product:read', 'report:view', 'shop:read', 'supplier:read', 'purchase_order:read'],
} as unknown as RequestUser;

/** The real tool definitions (names, descriptions, schemas) the model is offered; their handlers are never run. */
export function goldenToolDefs() {
  const registry = new ToolRegistry();
  const none = {} as never;
  new ReadToolsService(registry, none, none, none, none, none, none, none, none, none, none).onModuleInit();
  new ReportReadToolsService(registry, none, none, none).onModuleInit();
  return registry.toDefs(registry.listFor(GOLDEN_USER, {}));
}

export type GoldenCall = { name: string; input: Record<string, unknown>; isError: boolean };
export type GoldenRun = { text: string; calls: GoldenCall[] };

/** Asks the provider the case's question, answering each tool call from the case's fixtures. */
export async function runGoldenCase(provider: AiProvider, model: string, c: GoldenCase, today = '2026-12-19'): Promise<GoldenRun> {
  const calls: GoldenCall[] = [];
  const executeTool = async (call: AiToolCall) => {
    const fixture = c.fixtures[call.name];
    let isError = false;
    let content: string;
    if (fixture === undefined) {
      isError = true;
      content = `Tool failed: no data for ${call.name}`;
    } else {
      try {
        const value = typeof fixture === 'function' ? (fixture as (i: Record<string, unknown>) => unknown)(call.input) : fixture;
        content = JSON.stringify(value);
      } catch (err) {
        isError = true;
        content = `Tool failed: ${typeof err === 'string' ? err : err instanceof Error ? err.message : String(err)}`;
      }
    }
    calls.push({ name: call.name, input: call.input, isError });
    return { content, isError };
  };
  const result = await provider.runConversation({
    model,
    system: `${IN_APP_FULL_PROMPT}\n\nToday's date: ${today}.`,
    maxTokens: 1500,
    history: c.history ?? [],
    userMessage: c.question,
    tools: goldenToolDefs(),
    executeTool,
    maxToolRounds: 6,
  });
  return { text: result.text, calls };
}

/** Digits compared without commas, ₹, and spaces inside numbers: "₹1,48,250" matches "148250". */
export const plainNumbers = (text: string) => text.replace(/(?<=\d)[,\s](?=\d)/g, '').replace(/₹/g, '');

const subset = (actual: Record<string, unknown>, wanted: Record<string, unknown>) =>
  Object.entries(wanted).every(([k, v]) => String(actual[k]) === String(v));

export type GoldenScore = { id: string; pass: boolean; failures: string[] };

export function scoreGolden(c: GoldenCase, run: GoldenRun): GoldenScore {
  const failures: string[] = [];
  const names = run.calls.map((x) => x.name);
  let at = 0;
  for (const want of c.expectTools ?? []) {
    const found = names.indexOf(want, at);
    if (found < 0) failures.push(`did not call ${want}${names.includes(want) ? ' in the right order' : ''}`);
    else at = found + 1;
  }
  for (const no of c.forbidTools ?? []) if (names.includes(no)) failures.push(`called ${no}, which needs a detail it was not given`);
  for (const [tool, args] of Object.entries(c.expectArgs ?? {})) {
    const first = run.calls.find((x) => x.name === tool);
    if (first && !subset(first.input, args)) failures.push(`${tool} called with ${JSON.stringify(first.input)}, wanted ${JSON.stringify(args)}`);
  }
  if (c.maxToolCalls !== undefined && run.calls.length > c.maxToolCalls) failures.push(`${run.calls.length} tool calls, at most ${c.maxToolCalls}`);
  const plain = plainNumbers(run.text);
  // Numbers are compared without separators; anything else (a name, a currency sign) as written.
  const has = (needle: string) =>
    /\d/.test(needle) ? plain.toLowerCase().includes(plainNumbers(needle).toLowerCase()) : run.text.toLowerCase().includes(needle.toLowerCase());
  for (const need of c.mustInclude ?? []) if (!has(need)) failures.push(`reply is missing "${need}"`);
  for (const no of c.mustNotInclude ?? []) if (has(no)) failures.push(`reply has "${no}", which it must not`);
  for (const re of c.mustMatch ?? []) if (!re.test(run.text)) failures.push(`reply does not match ${re}`);
  if (!run.text.trim()) failures.push('empty reply');
  return { id: c.id, pass: failures.length === 0, failures };
}
