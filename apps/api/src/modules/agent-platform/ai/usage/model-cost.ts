/**
 * AI prices, as data. Every rate is an integer number of micro-US-dollars (millionths of a dollar) per million tokens,
 * so a call's cost is integer maths: tokens × rate fits well inside 2^53 (1M tokens × $100/Mtok = 1e14).
 *
 * Bump PRICING_VERSION whenever a rate changes: each usage row records the version it was priced with.
 *
 * Sources, checked when this table was written:
 * - Claude: Anthropic list prices. A cache write costs 1.25× the input rate for the 5-minute lifetime and 2× for the
 *   1-hour one; a cache read has its own rate per model. Claude Haiku 5.5 costs more when the prompt is over 100K
 *   tokens (`over100k`).
 * - DeepSeek: the cache-miss input rate from its pricing page (late 2025). DeepSeek bills cache hits for less, but its
 *   documentation could not be checked when this was written, so every prompt token is priced at the miss rate: never
 *   below the real cost. Verify at https://api-docs.deepseek.com/quick_start/pricing and set AI_MODEL_PRICES.
 * - Claude in Amazon Bedrock (ids like anthropic.claude-opus-5-5) is billed by AWS at its own rates; until those are
 *   entered it is priced at the Anthropic list price of the same model.
 *
 * A model missing here is not free: the assistant refuses to run on it (see `isPriced`), and a call that reaches one
 * anyway (a backup provider's model) is priced at the dearest rate in the table and marked estimated.
 */
export const PRICING_VERSION = '2026-12';
/** The day the built-in rates below were last checked against the providers' price pages. Change it with PRICING_VERSION. */
export const PRICING_CHECKED_ON = '2026-12-04';

export type ModelPrice = {
  input: number;
  output: number;
  cacheWrite5m: number;
  cacheWrite1h: number;
  cacheRead: number;
  /** Rates when the whole prompt (input, cache writes and reads) is over 100K tokens. */
  over100k?: Omit<ModelPrice, 'over100k'>;
};

const USD = 1_000_000;
/** List-price shape for Claude: writes are 1.25× and 2× the input rate. */
const claude = (input: number, output: number, cacheRead: number): ModelPrice => ({
  input: input * USD,
  output: output * USD,
  cacheWrite5m: Math.round(input * 1.25 * USD),
  cacheWrite1h: input * 2 * USD,
  cacheRead: Math.round(cacheRead * USD),
});

const flat = (input: number, output: number): ModelPrice => {
  const rate = Math.round(input * USD);
  return { input: rate, output: Math.round(output * USD), cacheWrite5m: rate, cacheWrite1h: rate, cacheRead: rate };
};

const BUILT_IN: Record<string, ModelPrice> = {
  'deepseek-chat': { input: 280_000, output: 420_000, cacheWrite5m: 280_000, cacheWrite1h: 280_000, cacheRead: 280_000 },
  'deepseek-reasoner': { input: 280_000, output: 420_000, cacheWrite5m: 280_000, cacheWrite1h: 280_000, cacheRead: 280_000 },
  'claude-opus-5-5': claude(4, 20, 0.2),
  'claude-sonnet-5-5': claude(2, 10, 0.1),
  'claude-haiku-5-5': { ...claude(0.1, 0.5, 0.01), over100k: claude(0.5, 2.5, 0.05) },
  'claude-fable-5-2': claude(8, 40, 0.2),
  // Amazon Nova, AWS price list for Mumbai (checked 2026-12-12). No cache is used, so cache rates are the input rate.
  'apac.amazon.nova-pro-v1:0': flat(0.94, 3.76),
  'global.amazon.nova-2-lite-v1:0': flat(0.35, 2.95),
  // Moonshot Kimi K3, the in-country (India) profile, AWS price list for Mumbai (checked 2026-12-12).
  'in.moonshotai.kimi-k3': flat(3.3, 16.5),
  // Kimi K3.1, the same profile, AWS model card (checked 2027-01-02): a cache write costs more than input, a read less.
  'in.moonshotai.kimi-k3.1': { ...flat(4.4, 22), cacheWrite5m: 5_500_000, cacheWrite1h: 5_500_000, cacheRead: 220_000 },
};

let overrides: Record<string, ModelPrice> = {};

/** Tokens of one provider call, by how they are billed. `inputTokens` is the uncached remainder only. */
export type CallTokens = {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  cacheWrite5mTokens?: number;
  cacheWrite1hTokens?: number;
};

/**
 * Prices from AI_MODEL_PRICES: JSON of model id → rates in micro-USD per million tokens, e.g.
 * {"deepseek.v3.2":{"input":620000,"output":1850000}}. Cache rates default to the input rate. Throws on a bad value,
 * so a mistake stops the app at start instead of billing wrongly.
 */
export function parseModelPrices(raw: string | undefined): Record<string, ModelPrice> {
  if (!raw?.trim()) return {};
  const parsed: unknown = JSON.parse(raw);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('AI_MODEL_PRICES must be a JSON object of model id to prices');
  const out: Record<string, ModelPrice> = {};
  for (const [model, value] of Object.entries(parsed as Record<string, unknown>)) {
    const rates = value as Record<string, unknown>;
    const rate = (key: string, fallback?: number): number => {
      const v = rates?.[key] ?? fallback;
      if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) throw new Error(`AI_MODEL_PRICES.${model}.${key} must be a whole number of micro-USD per million tokens`);
      return v;
    };
    const input = rate('input');
    out[model] = { input, output: rate('output'), cacheWrite5m: rate('cacheWrite5m', input), cacheWrite1h: rate('cacheWrite1h', input), cacheRead: rate('cacheRead', input) };
  }
  return out;
}

/** Applies AI_MODEL_PRICES (called once at start). */
export function setModelPriceOverrides(prices: Record<string, ModelPrice>): void {
  overrides = prices;
}

function priceOf(model: string): ModelPrice | null {
  const base = model.replace(/^(?:[a-z]{2,6}\.)?anthropic\./, '');
  return overrides[model] ?? overrides[base] ?? BUILT_IN[model] ?? BUILT_IN[base] ?? null;
}

/** Whether the model has a price, so its use can be billed. */
/** Every rate in use, for the AI Command Center: built-in rates, and AI_MODEL_PRICES entries marked as overrides. */
export function pricingTable(): Array<{ model: string; source: 'built_in' | 'override'; price: ModelPrice }> {
  const rows = new Map<string, { model: string; source: 'built_in' | 'override'; price: ModelPrice }>();
  for (const [model, price] of Object.entries(BUILT_IN)) rows.set(model, { model, source: 'built_in', price });
  for (const [model, price] of Object.entries(overrides)) rows.set(model, { model, source: 'override', price });
  return [...rows.values()].sort((a, b) => a.model.localeCompare(b.model));
}

export function isPriced(model: string): boolean {
  return priceOf(model) !== null;
}

/** The dearest rates known, for a call on a model with no price. */
function dearest(): ModelPrice {
  const all = [...Object.values(BUILT_IN), ...Object.values(overrides)];
  const max = (key: keyof Omit<ModelPrice, 'over100k'>) => Math.max(...all.map((p) => Math.max(p[key], p.over100k?.[key] ?? 0)));
  return { input: max('input'), output: max('output'), cacheWrite5m: max('cacheWrite5m'), cacheWrite1h: max('cacheWrite1h'), cacheRead: max('cacheRead') };
}

/**
 * The cost of one provider call in micro-USD, rounded up. `estimated` is true when the model has no price and the
 * dearest rates were used.
 */
export function callCostMicros(model: string, tokens: CallTokens): { micros: number; estimated: boolean } {
  const known = priceOf(model);
  const price = known ?? dearest();
  const read = tokens.cacheReadTokens ?? 0;
  const write5m = tokens.cacheWrite5mTokens ?? 0;
  const write1h = tokens.cacheWrite1hTokens ?? 0;
  const prompt = tokens.inputTokens + read + write5m + write1h;
  const rates = prompt > 100_000 && price.over100k ? price.over100k : price;
  const total =
    tokens.inputTokens * rates.input +
    tokens.outputTokens * rates.output +
    read * rates.cacheRead +
    write5m * rates.cacheWrite5m +
    write1h * rates.cacheWrite1h;
  return { micros: Math.ceil(total / 1_000_000), estimated: known === null };
}

/**
 * Cost in cents from token totals alone, for usage rows written before costs were stored (no cache split, so every
 * input token at the input rate). Unpriced models count as 0 here, as they always did.
 */
export function exactCostCents(model: string, inputTokens: number, outputTokens: number): number {
  const rate = priceOf(model);
  if (!rate) return 0;
  return (inputTokens * rate.input + outputTokens * rate.output) / 1_000_000 / 10_000;
}

/** Whole cents, for the older cost_cents column. */
export function microsToCents(micros: number): number {
  return Math.round(micros / 10_000);
}

/** Models the platform has pricing for (and so may bill tenants for). */
export function pricedModels(): string[] {
  return [...new Set([...Object.keys(BUILT_IN), ...Object.keys(overrides)])];
}
