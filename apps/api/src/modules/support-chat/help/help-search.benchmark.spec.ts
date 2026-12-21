import { HELP_ARTICLES } from './articles';
import { searchHelp } from './help-search';
import { EVAL_QUESTIONS, hitAtK } from './help-eval';

/**
 * The keyword scorer's benchmark, run on every test pass: the questions above must be found from their words alone, so a
 * change to the scorer (or the article texts) cannot quietly lose a hit. The meaning layer measured separately
 * (scripts/help-eval.ts) can only add matches on top of this baseline.
 */
describe('retrieval benchmark (keyword baseline)', () => {
  const articles = HELP_ARTICLES.map((article) => ({ ...article, keywords: seededKeywords(article.id), embedding: null }));
  const wanted = new Map(EVAL_QUESTIONS.map((q) => [q.question, q.article]));

  it('finds the article in the top 3 for every benchmark question', () => {
    const results = EVAL_QUESTIONS.map((q) => ({ question: q.question, hits: searchHelp(q.question, articles) }));
    const { top3, misses } = hitAtK(results, wanted);
    expect({ top3, misses }).toEqual({ top3: 100, misses: [] });
  });

  it('places most questions in the top 1', () => {
    const results = EVAL_QUESTIONS.map((q) => ({ question: q.question, hits: searchHelp(q.question, articles) }));
    const { top1 } = hitAtK(results, wanted);
    // The bot names the article it used, so the first hit is the one the customer reads. Not a hard line: a drop here
    // is worth a look before the article keywords are changed again.
    expect(top1).toBeGreaterThanOrEqual(60);
  });
});

/** The seeded keyword lists the knowledge-base migration ships (kept in step with it, in short). */
function seededKeywords(slug: string): string[] {
  const bySlug: Record<string, string[]> = {
    'create-po': ['po', 'purchase order', 'supplier order', 'buy', 'procure'],
    'rfq-bids': ['rfq', 'bid', 'quotation request', 'quote', 'tender', 'compare bids', 'award', 'vendor', 'vendors', 'supplier quotation'],
    'sales-quote': ['quote', 'quotation', 'estimate', 'price list to customer', 'convert to so'],
    'goods-receipt': ['gr', 'goods receipt', 'inward', 'delivery', 'receive stock', 'supplier delivery'],
    exports: ['pdf', 'csv', 'download', 'export', 'print', 'printable', 'excel'],
    'master-data': ['companies', 'plants', 'shops', 'storage location', 'locations', 'master data', 'bin'],
    'products-stock': ['sku', 'products', 'stock levels', 'min/max', 'reorder', 'thresholds', 'inventory', 'low stock', 'out of stock', 'bulk upload'],
    'goods-issue': ['gi', 'goods issue', 'issue stock', 'outward', 'deduct stock', 'dispatch out'],
    reports: ['reports', 'inventory report', 'sales report', 'procurement report', 'movements', 'analytics', 'kpi'],
    'jump-menu': ['jump', 'ctrl+k', 'cmd+k', 'command palette', 'quick find', 'keyboard shortcuts', 'shortcuts', 'compass'],
    'supplier-portal': ['supplier portal', 'invite supplier', 'supplier link', 'portal sign-in', 'supplier login', 'secure link'],
  };
  return bySlug[slug] ?? [];
}
