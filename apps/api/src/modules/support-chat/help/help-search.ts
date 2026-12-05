import { HELP_ARTICLES, type HelpArticle } from './articles';

const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'how', 'do', 'i', 'my', 'can', 'what', 'where', 'it', 'with', 'from', 'me', 'we', 'you', 'this', 'that']);

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    // Crude stemming so "invoices" finds "invoice" and "creating" finds "create".
    .map((w) => w.replace(/(ing|es|s)$/, ''));

export type HelpHit = { id: string; title: string; steps: string[]; score: number };

/** The best help articles for a question: words in the title count three times as much as words in the steps. */
export function searchHelp(query: string, limit = 3, articles: HelpArticle[] = HELP_ARTICLES): HelpHit[] {
  const terms = [...new Set(words(query))];
  if (terms.length === 0) return [];
  return articles
    .map((article) => {
      const title = new Set(words(article.title));
      const steps = new Set(words(article.steps.join(' ')));
      const score = terms.reduce((sum, term) => sum + (title.has(term) ? 3 : 0) + (steps.has(term) ? 1 : 0), 0);
      return { ...article, score };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
