import { callUsage } from '../provider/claude-messages';
import { callCostMicros, exactCostCents, isPriced, microsToCents, parseModelPrices, pricedModels, setModelPriceOverrides } from './model-cost';
import { allowanceMonthStart, allowanceNextMonthStart } from './user-allowance.service';

describe('callCostMicros', () => {
  afterEach(() => setModelPriceOverrides({}));

  it('prices input, output, cache reads and both cache write lifetimes separately, in whole micro-USD', () => {
    // Opus 5.5: $4 in, $20 out, $0.20 cache read, writes $5 (5 min) and $8 (1 h) per million tokens.
    const cost = callCostMicros('claude-opus-5-5', {
      inputTokens: 1_000,
      outputTokens: 500,
      cacheReadTokens: 10_000,
      cacheWrite5mTokens: 2_000,
      cacheWrite1hTokens: 1_000,
    });
    // 4000 + 10000 + 2000 + 10000 + 8000
    expect(cost).toEqual({ micros: 34_000, estimated: false });
  });

  it('rounds each call up, so many small calls are never billed as free', () => {
    expect(callCostMicros('deepseek-chat', { inputTokens: 1, outputTokens: 0 }).micros).toBe(1);
    expect(callCostMicros('deepseek-chat', { inputTokens: 0, outputTokens: 0 }).micros).toBe(0);
  });

  it('uses the Haiku rates for prompts over 100K tokens, counting cached tokens in the prompt size', () => {
    const small = callCostMicros('claude-haiku-5-5', { inputTokens: 100_000, outputTokens: 1_000 });
    expect(small.micros).toBe(10_000 + 500);
    const large = callCostMicros('claude-haiku-5-5', { inputTokens: 1_000, outputTokens: 1_000, cacheReadTokens: 100_000 });
    // $0.50 in, $2.50 out, $0.05 cache read above 100K.
    expect(large.micros).toBe(500 + 2_500 + 5_000);
  });

  it('prices Claude in Amazon Bedrock at the same model’s list price', () => {
    expect(callCostMicros('global.anthropic.claude-sonnet-5-5', { inputTokens: 1_000_000, outputTokens: 0 }).micros).toBe(2_000_000);
    expect(isPriced('anthropic.claude-opus-5-5')).toBe(true);
  });

  it('knows the prices of both Kimi models in India, with the cache rates of the newer one', () => {
    const million = { inputTokens: 1_000_000, outputTokens: 1_000_000 };
    expect(callCostMicros('in.moonshotai.kimi-k3', million)).toEqual({ micros: 19_800_000, estimated: false });
    expect(callCostMicros('in.moonshotai.kimi-k3.1', million)).toEqual({ micros: 26_400_000, estimated: false });
    expect(callCostMicros('in.moonshotai.kimi-k3.1', { inputTokens: 0, outputTokens: 0, cacheReadTokens: 1_000_000, cacheWrite5mTokens: 1_000_000 }).micros).toBe(5_720_000);
  });

  it('bills a model with no price at the dearest known rate and marks it estimated', () => {
    expect(isPriced('deepseek.v3.2')).toBe(false);
    const cost = callCostMicros('deepseek.v3.2', { inputTokens: 1_000_000, outputTokens: 1_000_000 });
    expect(cost.estimated).toBe(true);
    // Fable 5.2 is the dearest built-in: $8 in, $40 out.
    expect(cost.micros).toBe(48_000_000);
  });

  it('takes prices from AI_MODEL_PRICES, with cache rates defaulting to the input rate', () => {
    setModelPriceOverrides(parseModelPrices('{"deepseek.v3.2":{"input":620000,"output":1850000}}'));
    expect(isPriced('deepseek.v3.2')).toBe(true);
    expect(pricedModels()).toContain('deepseek.v3.2');
    expect(callCostMicros('deepseek.v3.2', { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 1_000_000 })).toEqual({ micros: 1_240_000, estimated: false });
  });

  it('rejects AI_MODEL_PRICES that would bill wrongly', () => {
    expect(() => parseModelPrices('[]')).toThrow(/JSON object/);
    expect(() => parseModelPrices('{"m":{"input":1.5,"output":2}}')).toThrow(/whole number/);
    expect(() => parseModelPrices('{"m":{"input":-1,"output":2}}')).toThrow(/whole number/);
    expect(() => parseModelPrices('{"m":{"input":1}}')).toThrow(/output/);
    expect(() => parseModelPrices('not json')).toThrow();
    expect(parseModelPrices('')).toEqual({});
  });

  it('keeps re-pricing old rows from token totals, in cents', () => {
    expect(exactCostCents('deepseek-chat', 1_000_000, 1_000_000)).toBeCloseTo(70);
    expect(exactCostCents('unknown-model', 1_000_000, 0)).toBe(0);
    expect(microsToCents(364)).toBe(0);
    expect(microsToCents(15_000)).toBe(2);
  });
});

describe('callUsage (Claude)', () => {
  it('splits cache writes by lifetime and keeps input as the uncached remainder', () => {
    const usage = callUsage({
      input_tokens: 120,
      output_tokens: 80,
      cache_read_input_tokens: 5_000,
      cache_creation_input_tokens: 900,
      cache_creation: { ephemeral_5m_input_tokens: 600, ephemeral_1h_input_tokens: 300 },
    } as never);
    expect(usage).toEqual({ inputTokens: 120, outputTokens: 80, cacheReadTokens: 5_000, cacheWrite5mTokens: 600, cacheWrite1hTokens: 300 });
  });

  it('counts writes at the 5-minute rate when the split is missing', () => {
    const usage = callUsage({ input_tokens: 10, output_tokens: 5, cache_creation_input_tokens: 400, cache_read_input_tokens: null } as never);
    expect(usage).toMatchObject({ cacheWrite5mTokens: 400, cacheWrite1hTokens: 0, cacheReadTokens: 0 });
  });
});

describe('allowance month (India time)', () => {
  it('starts on the 1st at midnight IST, which is 18:30 UTC the day before', () => {
    // 31 March 23:59 IST is still March.
    expect(allowanceMonthStart(new Date('2027-03-31T18:29:00Z')).toISOString()).toBe('2027-02-28T18:30:00.000Z');
    expect(allowanceNextMonthStart(new Date('2027-03-31T18:29:00Z')).toISOString()).toBe('2027-03-31T18:30:00.000Z');
    // 1 April 00:00 IST is April.
    expect(allowanceMonthStart(new Date('2027-03-31T18:30:00Z')).toISOString()).toBe('2027-03-31T18:30:00.000Z');
  });

  it('rolls over the year in December', () => {
    expect(allowanceNextMonthStart(new Date('2026-12-15T10:00:00Z')).toISOString()).toBe('2026-12-31T18:30:00.000Z');
    expect(allowanceMonthStart(new Date('2026-12-31T19:00:00Z')).toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});

describe('India-time windows', () => {
  // Server clocks in UTC (and anywhere else) must agree with the allowance about which day it is.
  it('starts the company day at midnight India time', () => {
    const { allowanceDayStart } = jest.requireActual('./india-time') as typeof import('./india-time');
    expect(allowanceDayStart(new Date('2026-12-10T18:29:00Z')).toISOString()).toBe('2026-12-09T18:30:00.000Z');
    expect(allowanceDayStart(new Date('2026-12-10T18:30:00Z')).toISOString()).toBe('2026-12-10T18:30:00.000Z');
    expect(allowanceDayStart(new Date('2026-12-31T20:00:00Z')).toISOString()).toBe('2026-12-31T18:30:00.000Z');
  });
});
