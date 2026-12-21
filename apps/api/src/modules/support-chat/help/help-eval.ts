import type { HelpHit } from './help-search';

/**
 * The retrieval benchmark: real-shaped customer questions and the article that must be hit@3 for the bot's answer to
 * stand on. Used two ways:
 * - the unit spec runs the set against the keyword scorer (the baseline; it must pass on its own), and
 * - scripts/help-eval.ts runs it against the hybrid scorer with a live embeddings call, to measure whether the meaning
 *   layer adds recall before anyone trusts it (it can only add matches, never remove one).
 */
export type EvalQuestion = { question: string; article: string };

export const EVAL_QUESTIONS: EvalQuestion[] = [
  { question: 'how do I raise an order with my supplier?', article: 'create-po' },
  { question: 'PO is stuck in draft, how do I send it out', article: 'create-po' },
  { question: 'asking three vendors to price something', article: 'rfq-bids' },
  { question: 'who quoted the lowest price for the rfq', article: 'rfq-bids' },
  { question: 'customer asked for a price list, how do I send one', article: 'sales-quote' },
  { question: 'turn the quotation into a sales order', article: 'sales-quote' },
  { question: 'goods arrived from supplier, how do I record it', article: 'goods-receipt' },
  { question: 'my GR was entered but stock did not change', article: 'goods-issue' },
  { question: 'save an invoice as a PDF for the customer', article: 'exports' },
  { question: 'where do I get the purchase list in excel', article: 'exports' },
  { question: 'adding our second branch office', article: 'master-data' },
  { question: 'setup storage bins in the warehouse', article: 'master-data' },
  { question: 'the app says a product is low, set a reorder alert', article: 'products-stock' },
  { question: 'take 20 bags out of store for dispatch', article: 'goods-issue' },
  { question: 'show me sales numbers for last month', article: 'reports' },
  { question: 'move between pages without the mouse', article: 'jump-menu' },
  { question: 'suppliers need to submit their prices online', article: 'supplier-portal' },
  { question: 'vendor cannot sign in to the portal link', article: 'supplier-portal' },
];

/** Hit@k for a set: the share of questions whose wanted article sits in the first k returns. */
export function hitAtK(results: Array<{ question: string; hits: HelpHit[] }>, wanted: Map<string, string>, k = 3): { top1: number; top3: number; misses: Array<{ question: string; got: string[]; wanted: string }> } {
  let top1 = 0;
  let top3 = 0;
  const misses: Array<{ question: string; got: string[]; wanted: string }> = [];
  for (const result of results) {
    const expected = wanted.get(result.question)!;
    if (result.hits[0]?.id === expected) top1 += 1;
    if (result.hits.slice(0, k).some((hit) => hit.id === expected)) top3 += 1;
    else misses.push({ question: result.question, got: result.hits.slice(0, 3).map((hit) => hit.id), wanted: expected });
  }
  return { top1: Math.round((top1 / results.length) * 1000) / 10, top3: Math.round((top3 / results.length) * 1000) / 10, misses };
}
