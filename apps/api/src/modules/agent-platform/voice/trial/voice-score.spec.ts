import { PARTIES, SENTENCES, type Sentence } from './trial-sentences';
import { partiesHeard, productsHeard, scoreSentence } from './voice-score';

const sentence = (id: string): Sentence => SENTENCES.find((s) => s.id === id)!;

describe('what was heard, compared with the sheet', () => {
  it('takes English words written in Tamil letters', () => {
    const score = scoreSentence(sentence('mt-11'), 'குமார் ஏஜென்சீஸ் கிட்ட 25 பேக் சுகர், 40 கிலோ தூர் தால் ஆர்டர் போடு.');
    expect(score).toMatchObject({ numbers: 2, numbersRight: 2, products: 2, productsRight: 2, parties: 1, partiesRight: 1, wordsWrong: 0, allRight: true });
  });

  it('forgives a slip in a name, as the assistant does', () => {
    expect(productsHeard('25 மூட்டை சக்கரை', 'ta')).toContain('sugar');
    expect(productsHeard('24 मैगी नूडल्स', 'hi')).toContain('maggi');
    expect(productsHeard('10 kilos of basmathi rice', 'en')).toContain('basmati');
  });

  it('does not take a word that only part of a name is like, or that two products share', () => {
    expect(productsHeard('40 kilos of door handle', 'en')).not.toContain('toorDal');
    expect([...productsHeard('5 kilos of rice', 'en')]).toEqual([]);
    expect([...productsHeard('20 पेन', 'hi')]).toEqual([]);
  });

  it('does not take a person for a product that is spelt nearly alike', () => {
    for (const name of Object.values(PARTIES)) expect([name, ...productsHeard(`40 bags from ${name}`, 'en')]).toEqual([name]);
    expect([...productsHeard('आशा स्टोर्स को 5 किलो', 'hi')]).toEqual([]);
    expect([...productsHeard('आशा स्टोर्स को 5 किलो आटा', 'hi')]).toEqual(['wheatFlour']);
    expect([...productsHeard('25 bags of suger from Kumar Agencies', 'en')]).toEqual(['sugar']);
  });

  it('finds a person in any letters, and not by the word for the trade', () => {
    expect([...partiesHeard('குமார் ஏஜென்சீஸ் கிட்ட ஆர்டர் போடு')]).toEqual(['kumar']);
    expect([...partiesHeard('मुरुगन ट्रेडर्स से')]).toEqual(['murugan']);
    expect([...partiesHeard('order from the traders')]).toEqual([]);
  });

  it('counts a number heard for another as one mistake, and names what is wrong', () => {
    const score = scoreSentence(sentence('en-11'), 'Order 25 bags of sugar and 14 kilos of door handle from Kumar Agencies.');
    expect(score).toMatchObject({ numbers: 2, numbersRight: 1, products: 2, productsRight: 1, partiesRight: 1, allRight: false });
    expect(score.wrong).toEqual(['numbers 1 of 2, 1 that nobody said', 'Toor Dal not found']);
  });

  it('counts a number that nobody said against the sentence', () => {
    expect(scoreSentence(sentence('en-01'), 'How much sugar is left? 7')).toMatchObject({ numbers: 1, numbersRight: 0, allRight: false });
  });

  it('does not take "दो" at the end of an order for a number', () => {
    const score = scoreSentence(sentence('hi-14'), 'आशा स्टोर्स को 3 लीटर मूंगफली तेल, 5 किलो आटा और 4 पैकेट नमक दे दो।');
    expect(score).toMatchObject({ numbers: 3, numbersRight: 3, allRight: true });
    expect(score.wordsWrong).toBe(1);
  });

  it('counts every word when nothing was heard', () => {
    const score = scoreSentence(sentence('ta-21'), '');
    expect(score).toMatchObject({ numbers: 2, numbersRight: 0, products: 1, productsRight: 0, parties: 0, words: 4, wordsWrong: 4, allRight: false });
  });
});
