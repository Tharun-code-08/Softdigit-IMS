import { cacheableAnswer, ownWords } from './answer-cache.eligibility';
import { similarity } from './embedding.service';
import { normalizeQuestion } from './normalize';

/** Workspaces that must have had the same answer before it is shared with all. */
export const WORKSPACES_TO_SHARE = 3;
/** How close two answers must be to count as the same answer. */
export const ANSWER_AGREEMENT = 0.85;

export type Learnt = {
  id: string;
  companyId: string | null;
  question: string;
  questionHash: string;
  language: string;
  promptVersion: string;
  contextHash: string;
  embedding: Uint8Array | null;
  answer: string;
  answerEmbedding: Uint8Array | null;
};

export type Promotion<T extends Learnt> = { entry: T; sources: T[] };

/** The same question: word for word, or the same meaning with the same words of its own. */
export function sameQuestion(a: Learnt, b: Learnt, match: number): boolean {
  if (a.promptVersion !== b.promptVersion || a.contextHash !== b.contextHash || a.language !== b.language) return false;
  return a.questionHash === b.questionHash || (ownWords(a.question) === ownWords(b.question) && similarity(a.embedding, b.embedding) >= match);
}

const agrees = (a: Learnt, b: Learnt) => a.answer === b.answer || similarity(a.answerEmbedding, b.answerEmbedding) >= ANSWER_AGREEMENT;

/**
 * Whether an answer is safe to show every workspace: nothing in it that only one of them wrote. Every word outside the
 * app's vocabulary must appear in another company's answer too, and no source company's or store's name may appear.
 */
function leaksNothing(entry: Learnt, sources: Learnt[], names: readonly string[]): boolean {
  const others = sources.filter((s) => s.companyId !== entry.companyId).map((s) => ` ${normalizeQuestion(s.answer)} `);
  const corroborated = ownWords(normalizeQuestion(entry.answer))
    .split(' ')
    .every((word) => !word || others.some((text) => text.includes(` ${word} `)));
  const said = ` ${normalizeQuestion(entry.answer)} ${entry.question} `;
  return corroborated && !names.some((name) => name.length >= 3 && said.includes(` ${name} `));
}

/**
 * The answers ready to be shared. A question qualifies when it uses only the app's own words, at least three
 * workspaces were given an answer to it, those answers agree, and the one chosen passes the leak check.
 * `names` are the normalised names of every contributing company and its stores.
 */
export function findPromotions<T extends Learnt>(entries: T[], shared: Learnt[], match: number, names: (companyIds: string[]) => readonly string[]): Promotion<T>[] {
  const taken = new Set<string>();
  const out: Promotion<T>[] = [];
  for (const seed of entries) {
    if (taken.has(seed.id) || ownWords(seed.question) !== '' || shared.some((s) => sameQuestion(s, seed, match))) continue;
    if (out.some((p) => sameQuestion(p.entry, seed, match))) continue;
    const sources = entries.filter((e) => !taken.has(e.id) && e.companyId !== null && sameQuestion(seed, e, match));
    const companies = [...new Set(sources.map((s) => s.companyId!))];
    if (companies.length < WORKSPACES_TO_SHARE) continue;
    const agreeing = (c: T) => new Set(sources.filter((s) => agrees(c, s)).map((s) => s.companyId)).size;
    const blocked = names(companies);
    const entry = [...sources]
      .sort((a, b) => agreeing(b) - agreeing(a))
      .find((c) => agreeing(c) >= WORKSPACES_TO_SHARE && cacheableAnswer(c.answer) && leaksNothing(c, sources, blocked));
    if (!entry) continue;
    for (const s of sources) taken.add(s.id);
    out.push({ entry, sources });
  }
  return out;
}
