import { similarity } from '../../agent-platform/free-answers/embedding.service';

const STOP = new Set(['a', 'an', 'the', 'to', 'of', 'in', 'on', 'for', 'and', 'or', 'is', 'are', 'how', 'do', 'i', 'my', 'can', 'what', 'where', 'it', 'with', 'from', 'me', 'we', 'you', 'this', 'that']);

const words = (text: string) =>
  text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length > 1 && !STOP.has(w))
    // Crude stemming so "invoices" finds "invoice" and "creating" finds "create".
    .map((w) => w.replace(/(ing|es|s)$/, ''));

export type HelpHit = { id: string; title: string; steps: string[]; score: number };

/** A searchable article row: the same shape however it was loaded (from the database or the compile-time list). */
export type ScorableArticle = Scorable & { embedding?: Float32Array | Uint8Array | null };
export type Scorable = { id: string; title: string; steps: string[]; keywords: string[] };

/** Keyword scores run above this bar (a full title match is 3+); a semantic match counts against the same scale. */
const SEMANTIC_WEIGHT = 6;
/** A close-meaning match below this similarity is not included on its own; it merely orders what the words already found. */
export const DEFAULT_SEMANTIC_MIN = 0.8;

const clampSemantic = (value: number, min: number): number => (value >= min ? value : 0);

/**
 * The best help articles for a question, keyword search plus meaning.
 * Keywords: a title word counts three, a keyword two, a step word one — the scored baseline, unchanged.
 * Semantics, when a query vector came back for the question: an article's meaning adds up to another strong hit's
 * worth, so "can't get into the purchase screen" finds the access article the words missed altogether. An article
 * matched only by meaning must clear `semanticMin`; a near-miss below it just re-orders the keyword list.
 */
export function searchHelp(query: string, articles: ScorableArticle[], limit = 3, queryVector: Float32Array | Uint8Array | null = null, semanticMin = DEFAULT_SEMANTIC_MIN): HelpHit[] {
  const terms = [...new Set(words(query))];
  const scored = articles.map((article) => {
    const title = new Set(words(article.title));
    const keywords = new Set(words(article.keywords.join(' ')));
    const steps = new Set(words(article.steps.join(' ')));
    const keywordScore = terms.reduce((sum, term) => sum + (title.has(term) ? 3 : 0) + (keywords.has(term) ? 2 : 0) + (steps.has(term) ? 1 : 0), 0);
    const semantic = clampSemantic(similarity(article.embedding, queryVector), semanticMin) * SEMANTIC_WEIGHT;
    return { id: article.id, title: article.title, steps: article.steps, score: keywordScore + semantic };
  });
  return scored
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
