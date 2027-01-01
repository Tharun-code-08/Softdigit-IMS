import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { readHeard } from './heard-words';
import { PARTIES, SAID, SENTENCES } from './trial-sentences';
import { FOLDER } from './voice-trial';
import { partiesHeard, productName, productsHeard, scoreSentence } from './voice-score';

const ROOT = join(__dirname, '../../../../../../..');
const ofSet = (set: string) => SENTENCES.filter((s) => s.set === set);

describe('the sentences people read for the voice trial', () => {
  it('are thirty in each language, and thirty mixed ones', () => {
    expect(['en', 'hi', 'ta', 'mh', 'mt'].map((set) => ofSet(set).length)).toEqual([30, 30, 30, 15, 15]);
    expect(new Set(SENTENCES.map((s) => s.id)).size).toBe(120);
  });

  it('say the same numbers in every language', () => {
    const sorted = (numbers: number[]) => [...numbers].sort((a, b) => a - b);
    for (const sentence of SENTENCES) {
      const { numbers } = readHeard(sentence.text);
      const wanted = SAID[Number(sentence.id.slice(3)) - 1]!.numbers;
      expect([sentence.id, sorted(numbers.map((n) => n.value))]).toEqual([sentence.id, sorted(wanted)]);
      // A word like "दो", which may be no number at all, cannot be scored.
      expect([sentence.id, numbers.some((n) => n.unsure)]).toEqual([sentence.id, false]);
    }
  });

  it('have at least fifty numbers in each language, so that two readers give a hundred', () => {
    expect(SAID.reduce((sum, said) => sum + said.numbers.length, 0)).toBeGreaterThanOrEqual(50);
  });

  // A sentence that fails here would measure our matching and not the hearing.
  it.each(SENTENCES.map((s) => [s.id, s] as const))('%s is all right when it is heard as it stands', (_id, sentence) => {
    const score = scoreSentence(sentence, sentence.text);
    expect([score.wrong, score.wordsWrong]).toEqual([[], 0]);
    expect(score.numbers + score.products + score.parties).toBeGreaterThan(0);
  });

  it('are not right when a product or a person is left out', () => {
    const without = (text: string, name: string) => {
      const rest = text.replace(new RegExp(`${name}s?`, 'i'), 'xxx');
      expect(rest).not.toBe(text);
      return rest;
    };
    for (const { id, set, text, products, party } of SENTENCES) {
      // Hindi and Tamil sentences have brands and people in their own letters, not as the lists have them.
      const ownLetters = set === 'hi' || set === 'ta';
      for (const product of products) {
        const name = productName(product, set);
        if (ownLetters && /^[a-z ]+$/i.test(name)) continue;
        expect([id, product, productsHeard(without(text, name), set).has(product)]).toEqual([id, product, false]);
      }
      if (party && !ownLetters) expect([id, partiesHeard(without(text, PARTIES[party])).has(party)]).toEqual([id, false]);
    }
  });

  it('stand on the sheet for the readers, word for word', () => {
    const sheet = readFileSync(join(ROOT, 'docs/voice-trial-sheet.md'), 'utf8');
    const rows = [...sheet.matchAll(/^\| ([a-z]{2}-\d{2}) \| (.+?) \|\r?$/gm)].map(([, id, text]) => [id, text]);
    expect(rows).toEqual(SENTENCES.map((s) => [s.id, s.text]));
  });

  it('are recorded into a folder that git ignores', () => {
    expect(readFileSync(join(ROOT, '.gitignore'), 'utf8').split(/\r?\n/)).toContain(`/${FOLDER}/`);
  });
});
