import { matchParty, matchProduct, normalizeName, partiesNamed, productsNamed, productsSounded, type PartyCandidate, type ProductCandidate } from '@/common/matching/name-matching';
import { soundsAlike } from '@/common/matching/sound';
import { fitNumbers, readHeard } from './heard-words';
import { PARTIES, PRODUCTS, type PartyId, type ProductId, type Sentence, type SetCode } from './trial-sentences';

/** What one recording got right, heard in one way. */
export type Score = {
  /** The numbers that were said, and one more for each that was heard on top of them. One heard for another is one mistake. */
  numbers: number;
  numbersRight: number;
  products: number;
  productsRight: number;
  parties: number;
  partiesRight: number;
  words: number;
  /** Words that are missing, other or too many. */
  wordsWrong: number;
  /** Every number, product and name, and no number made up. Whether the sentence could be sent untouched, a person says. */
  allRight: boolean;
  /** What went wrong, for the person who reads the result. */
  wrong: string[];
};

/** The name a product has in the list of the shop that speaks this way; mixed speech uses the English names. */
export const productName = (id: ProductId, set: SetCode): string => PRODUCTS[id][set === 'hi' || set === 'ta' ? set : 'en'];

const catalogueOf = (set: SetCode): ProductCandidate[] =>
  (Object.keys(PRODUCTS) as ProductId[]).map((id) => ({ id, productCode: '', description: productName(id, set), uom: '', gstRate: 0 }));
// Made once: the matching keeps an index for each list.
const CATALOGUES: Record<SetCode, ProductCandidate[]> = { en: catalogueOf('en'), hi: catalogueOf('hi'), ta: catalogueOf('ta'), mh: catalogueOf('mh'), mt: catalogueOf('mt') };
const PARTY_LIST: PartyCandidate[] = (Object.keys(PARTIES) as PartyId[]).map((id) => ({ id, name: PARTIES[id], gstin: null, phone: null }));

const wordsOf = (text: string) => normalizeName(text).split(' ').filter(Boolean).slice(0, 60);

/** Every run of up to four words: what the assistant may hand over as the name of a product or a person. */
function runs(words: string[]): string[] {
  return words.flatMap((_, from) => [1, 2, 3, 4].filter((length) => from + length <= words.length).map((length) => words.slice(from, from + length).join(' ')));
}

/** Whether every word of the product's name has one like it in what was said: "door" alone has not named Toor Dal. */
function saidInFull(said: string, product: ProductCandidate): boolean {
  const back = matchProduct({ name: product.description }, [{ ...product, description: said }], []);
  return Boolean(back.productId ?? back.closest);
}

/** The products that the assistant's own matching finds in the heard words, slips and other letters included. */
export function productsHeard(text: string, set: SetCode): Set<string> {
  const products = CATALOGUES[set];
  const found = new Set([...productsNamed(text, products), ...productsSounded(text, products).map((s) => s.product)].map((p) => p.id));
  // A person's name is never taken for a product, though some are spelt nearly alike: "kumar" and "sugar", "आशा" and "आटा".
  for (const name of runs(wordsOf(text).filter((word) => !partiesHeard(word).size))) {
    const match = matchProduct({ name }, products, []);
    const close = products.find((p) => p.id === match.closest);
    const id = match.productId ?? match.onlyFit ?? (close && saidInFull(name, close) ? close.id : undefined);
    if (id) found.add(id);
  }
  return found;
}

/** The customers and suppliers that the assistant's own matching finds in the heard words. */
export function partiesHeard(text: string): Set<string> {
  const found = new Set(partiesNamed(text, PARTY_LIST).map((p) => p.id));
  for (const name of runs(wordsOf(text))) {
    const match = matchParty({ name, gstin: null, phone: null }, PARTY_LIST);
    const id = match.id ?? match.onlyFit;
    if (id) found.add(id);
  }
  return found;
}

/** How many words differ, counted the usual way: one missing, one too many or one for another is one. */
function wordsApart(said: string[], heard: string[]): number {
  const alike = (a: string, b: string) => a === b || soundsAlike(a, b);
  let row = [0, ...heard.map((_, i) => i + 1)];
  said.forEach((word, i) => {
    const next = [i + 1];
    heard.forEach((other, j) => next.push(Math.min(next[j]! + 1, row[j + 1]! + 1, row[j]! + (alike(word, other) ? 0 : 1))));
    row = next;
  });
  return row[row.length - 1]!;
}

/** Compares what the speech service wrote with what stood on the sheet. */
export function scoreSentence(sentence: Sentence, heard: string): Score {
  const said = readHeard(sentence.text);
  const got = readHeard(heard);
  const wanted = said.numbers.map((n) => n.value);
  const { right, madeUp } = fitNumbers(wanted, got.numbers);
  const numbers = right + Math.max(wanted.length - right, madeUp);
  const products = productsHeard(heard, sentence.set);
  const missing = sentence.products.filter((id) => !products.has(id)).map((id) => productName(id, sentence.set));
  const party = sentence.party && !partiesHeard(heard).has(sentence.party) ? [PARTIES[sentence.party]] : [];
  const wrong = [
    ...(right < numbers ? [`numbers ${right} of ${wanted.length}${madeUp ? `, ${madeUp} that nobody said` : ''}`] : []),
    ...[...missing, ...party].map((name) => `${name} not found`),
  ];
  return {
    numbers,
    numbersRight: right,
    products: sentence.products.length,
    productsRight: sentence.products.length - missing.length,
    parties: sentence.party ? 1 : 0,
    partiesRight: sentence.party ? 1 - party.length : 0,
    words: said.words.length,
    wordsWrong: wordsApart(said.words, got.words),
    allRight: wrong.length === 0,
    wrong,
  };
}
