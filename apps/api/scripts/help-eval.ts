import { ConfigService } from '@nestjs/config';
import { EmbeddingService, toBytes } from '../src/modules/agent-platform/free-answers/embedding.service';
import { HELP_ARTICLES } from '../src/modules/support-chat/help/articles';
import { searchHelp, type ScorableArticle } from '../src/modules/support-chat/help/help-search';
import { EVAL_QUESTIONS, hitAtK } from '../src/modules/support-chat/help/help-eval';

/**
 * The hybrid retrieval measurement, against a live embeddings call:
 *   npm run ai:eval:help
 * Compares keyword-only with keyword-plus-meaning on the benchmark questions, printing hit@1 and hit@3 for both. The
 * meaning layer can only add matches (its score blends in atop the keyword score), so the interesting number is where
 * hybrid's hit@k beats the baseline's. Run before bumping SEMANTIC_WEIGHT or the minimum similarity.
 */
async function main(): Promise<void> {
  const config = new ConfigService();
  const embeddings = new EmbeddingService(config);
  const wanted = new Map(EVAL_QUESTIONS.map((q) => [q.question, q.article]));
  const articles: Array<ScorableArticle & { embedding: Uint8Array | null }> = [];
  for (const article of HELP_ARTICLES) {
    const vector = await embeddings.embed([article.title, ...article.steps.slice(0, 4)].join('\n'));
    articles.push({ ...article, keywords: seededKeywords(article.id), embedding: vector ? toBytes(vector) : null });
  }
  const missing = articles.filter((article) => article.embedding === null);
  if (missing.length > 0) {
    console.log(`Embeddings off or unreachable (${missing.length} articles unembedded); cannot measure the hybrid layer.`);
    process.exitCode = 1;
    return;
  }

  const keywordRuns: Array<{ question: string; hits: ReturnType<typeof searchHelp> }> = [];
  const hybridRuns: Array<{ question: string; hits: ReturnType<typeof searchHelp> }> = [];
  for (const entry of EVAL_QUESTIONS) {
    const queryVector = await embeddings.embed(entry.question);
    keywordRuns.push({ question: entry.question, hits: searchHelp(entry.question, articles) });
    hybridRuns.push({ question: entry.question, hits: searchHelp(entry.question, articles, 3, queryVector) });
  }

  const keyword = hitAtK(keywordRuns, wanted);
  const hybrid = hitAtK(hybridRuns, wanted);
  console.log(`Retrieval over ${EVAL_QUESTIONS.length} benchmark questions across ${articles.length} articles:`);
  console.log(`  keyword only: hit@1 ${keyword.top1}%, hit@3 ${keyword.top3}%`);
  console.log(`  hybrid:       hit@1 ${hybrid.top1}%, hit@3 ${hybrid.top3}%`);
  const hybridMisses = hybrid.misses.map((miss) => `  ${miss.question} → got [${miss.got.join(', ')}], wanted ${miss.wanted}`);
  if (hybridMisses.length > 0) console.log(`Still missed with meaning in play:\n${hybridMisses.join('\n')}`);
  // The meaning layer must not lose the words' hits: a regression here bars the change.
  if (hybrid.top3 < keyword.top3) {
    console.log('REGRESSION: hybrid scored below the keyword baseline. Do not ship this scorer.');
    process.exitCode = 1;
  }
}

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

void main();
