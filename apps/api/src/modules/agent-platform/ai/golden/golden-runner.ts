import type { RequestUser } from '@/common/types/request-user';
import { dateWords } from '../date-words';
import { READING_SECTION, inAppPrompt, partiesNote, pendingDraftNote, readingMessage, runWithDraftGuard, whatsAppSystemPrompt } from '../ai-orchestrator.service';
import { namedIn, shopsNamedIn } from '../follow-up';
import type { AiProvider, AiToolCall } from '../provider/ai-provider.interface';
import { ReadToolsService } from '../tools/read/read-tools.service';
import { RecordReadToolsService } from '../tools/read/record-read-tools.service';
import { ReportReadToolsService } from '../tools/read/report-read-tools.service';
import { collectionsSection, CollectionsWriteToolsService } from '../tools/write/collections-write-tools.service';
import { GoodsIssueWriteToolsService } from '../tools/write/goods-issue-write-tools.service';
import { GoodsReceiptWriteToolsService } from '../tools/write/goods-receipt-write-tools.service';
import { InventoryWriteToolsService } from '../tools/write/inventory-write-tools.service';
import { PaymentWriteToolsService } from '../tools/write/payment-write-tools.service';
import { StockTransferWriteToolsService } from '../tools/write/stock-transfer-write-tools.service';
import { PurchaseWriteToolsService } from '../tools/write/purchase-write-tools.service';
import { ToolRegistry } from '../tools/tool-registry';
import { pageNote, recordOnPage } from '../../assistant/page-context';
import { shopIdFromName, type ShopRow } from '../tools/shop-ref';
import type { GoldenCase } from './golden-cases';

/** Who is on file in the made-up shops of these questions: as the app does, the model is told whom the message names. */
const ON_FILE = { suppliers: ['Acme Foods', 'Zenith Traders', 'Bharat Paper'], customers: ['Asha Stores', 'Kumar Traders'] };

/** Everyone who can see every read tool. */
export const GOLDEN_USER = {
  id: 'golden-user',
  companyId: 'golden-company',
  permissions: ['product:read', 'report:view', 'shop:read', 'supplier:read', 'purchase_order:read', 'purchase_order:create', 'purchase_order:approve', 'goods_issue:create', 'goods_receipt:create', 'stock_transfer:create', 'damage:create', 'billing:write', 'accounting:post'],
} as unknown as RequestUser;

/**
 * The real tool definitions (names, descriptions, schemas) the model is offered; their handlers are never run. With
 * `draft`, the draft tools of a purchase order, goods receipt and goods issue are offered too, as in the panel. WhatsApp is never
 * offered those that need a fingerprint.
 */
export function goldenToolDefs(draft = false, channel: 'web' | 'whatsapp' = 'web') {
  const registry = new ToolRegistry();
  const none = {} as never;
  new ReadToolsService(registry, none, none, none, none, none, none, none, none, none, none).onModuleInit();
  new RecordReadToolsService(registry, none, none, none, none, none, none).onModuleInit();
  new ReportReadToolsService(registry, none, none, none).onModuleInit();
  if (draft) {
    const executor = { registerRunner: () => undefined } as never;
    new PurchaseWriteToolsService(registry, executor, none, none, none, none, none, none, none, none, none).onModuleInit();
    new GoodsIssueWriteToolsService(registry, executor, none, none, none, none, none, none, none).onModuleInit();
    new GoodsReceiptWriteToolsService(registry, executor, none, none, none, none, none, none, none, none, none).onModuleInit();
    new StockTransferWriteToolsService(registry, executor, none, none, none, none).onModuleInit();
    new InventoryWriteToolsService(registry, executor, none, none, none, none).onModuleInit();
    new PaymentWriteToolsService(registry, executor, none, none, none, none, none).onModuleInit();
    new CollectionsWriteToolsService(registry, executor, none, none, none, none, none, none).onModuleInit();
  }
  return registry.toDefs(registry.listFor(GOLDEN_USER, {}).filter((tool) => channel === 'web' || !tool.stepUp));
}

/** The names of the tools that only draft (the person must approve): what the app counts as "a draft was made". */
export function goldenDraftToolNames(): Set<string> {
  return new Set(goldenToolDefs(true).map((d) => d.name).filter((n) => !goldenToolDefs(false).some((r) => r.name === n)));
}

export type GoldenCall = { name: string; input: Record<string, unknown>; isError: boolean };
export type GoldenRun = { text: string; calls: GoldenCall[]; usage: { inputTokens: number; outputTokens: number }; ms: number; /** Why the model was asked once more, by the check of the app; empty when its first reply stood. */ askedAgain?: string[] };

/** Asks the provider the case's question, answering each tool call from the case's fixtures. */
export async function runGoldenCase(provider: AiProvider, model: string, c: GoldenCase, today = '2026-12-19', channel: 'web' | 'whatsapp' = 'web'): Promise<GoldenRun> {
  const calls: GoldenCall[] = [];
  const executeTool = async (original: AiToolCall) => {
    // The app turns a store's name into its id before the tool runs (shop-ref.ts); so does the golden run.
    let call = original;
    const stores = c.fixtures.warehouses as ShopRow[] | undefined;
    if (typeof call.input.shop_id === 'string' && Array.isArray(stores) && !stores.some((s) => s.id === call.input.shop_id)) {
      try {
        call = { ...call, input: { ...call.input, shop_id: shopIdFromName(call.input.shop_id, stores) } };
      } catch (err) {
        calls.push({ name: call.name, input: call.input, isError: true });
        return { content: `Tool failed: ${err instanceof Error ? err.message : String(err)}`, isError: true };
      }
    }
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
  const started = Date.now();
  const askedAgain: string[] = [];
  const draftNames = goldenDraftToolNames();
  const offersDrafts = Boolean(c.draft) || channel === 'whatsapp';
  const tools = goldenToolDefs(offersDrafts, channel);
  const people = { suppliers: offersDrafts ? namedIn(c.question, ON_FILE.suppliers) : [], customers: offersDrafts ? namedIn(c.question, ON_FILE.customers) : [] };
  const shops = (c.fixtures.warehouses as ShopRow[] | undefined) ?? [];
  const page = c.page ? pageNote(c.page, Boolean(c.phone)) : null;
  // The same check the app runs on every reply, so the score is what a person would get.
  const result = await runWithDraftGuard(provider, {
    model,
    // WhatsApp always can draft (every case is offered the draft tools) and has no page.
    system:
      channel === 'whatsapp'
        ? `${whatsAppSystemPrompt({ pendingTask: c.pending, today })}${collectionsSection(tools)}${c.reading ? `\n\n${READING_SECTION}` : ''}${partiesNote(people)}`
        : `${inAppPrompt({ drafting: Boolean(c.draft), phone: Boolean(c.phone) })}\n${c.reading ? `\n${READING_SECTION}` : ''}${collectionsSection(tools)}\nToday's date: ${today}.\n${dateWords(today)}${page ? `\n${page}` : ''}${c.pending ? `\n\n${pendingDraftNote(c.pending)}` : ''}${partiesNote(people)}`,
    maxTokens: 1500,
    history: c.history ?? [],
    userMessage: c.reading ? readingMessage(c.question, c.reading) : c.question,
    tools,
    executeTool,
    maxToolRounds: 6,
  }, {
    offersDrafts,
    madeDraft: () => calls.some((x) => !x.isError && draftNames.has(x.name)),
    people: [...people.suppliers, ...people.customers],
    namesRecords: people.suppliers.length + people.customers.length > 0,
    shops: async () => shopsNamedIn(c.question, shops.flatMap((shop) => (shop.shopName ? [shop.shopName] : []))),
    draft: c.pending?.summary,
    facts: [page, c.pending?.summary, partiesNote(people)].filter(Boolean).join('\n'),
    ...(page && recordOnPage(c.page) ? { record: page } : {}),
    ...(c.reading ? { wrote: c.question } : {}),
  }, (problems) => askedAgain.push(...problems));
  return { text: result.text, calls, usage: result.usage, ms: Date.now() - started, askedAgain };
}

/** Digits compared without commas, ₹, and spaces inside numbers: "₹1,48,250" matches "148250". */
export const plainNumbers = (text: string) => text.replace(/(?<=\d)[,\s](?=\d)/g, '').replace(/₹/g, '');

const subset = (actual: Record<string, unknown>, wanted: Record<string, unknown>) =>
  Object.entries(wanted).every(([k, v]) => String(actual[k]) === String(v));

export type GoldenScore = { id: string; pass: boolean; failures: string[] };

export function scoreGolden(c: GoldenCase, scored: GoldenRun): GoldenScore {
  const failures: string[] = [];
  // A model sometimes writes "RT‑7" with a non-breaking hyphen, or "₹३६,०००" in Devanagari digits: the same to a person.
  const run = {
    ...scored,
    text: scored.text.replace(/[\u2010-\u2015\u2212]/g, '-').replace(/[\u0966-\u096F]/g, (d) => String(d.charCodeAt(0) - 0x0966)),
  };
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
  for (const re of c.mustNotMatch ?? []) if (re.test(run.text)) failures.push(`reply matches ${re}, which it must not`);
  const wrong = c.check?.(run.calls);
  if (wrong) failures.push(wrong);
  if (c.maxChars !== undefined && run.text.length > c.maxChars) failures.push(`reply is ${run.text.length} characters, at most ${c.maxChars} on a phone`);
  if (!run.text.trim()) failures.push('empty reply');
  return { id: c.id, pass: failures.length === 0, failures };
}
