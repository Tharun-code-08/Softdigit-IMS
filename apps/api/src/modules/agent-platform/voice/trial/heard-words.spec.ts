import { fitNumbers, readHeard } from './heard-words';

/** The numbers that were read, one that may be another word in brackets. */
const numbersOf = (text: string) => readHeard(text).numbers.map((n) => (n.unsure ? `(${n.value})` : String(n.value)));

describe('numbers in heard words', () => {
  it.each([
    ['₹1,250 and 1,16,000', ['1250', '116000']],
    ['25,50 kg', ['25', '50']],
    ['5kg at 18% GST', ['5', '18']],
    ['Rs. 250.50 only', ['250.5']],
    ['twenty five bags', ['25']],
    ['twelve hundred fifty', ['1250']],
    ['one thousand two hundred and fifty rupees', ['1250']],
    ['twelve thousand fifty', ['12050']],
    ['one lakh sixteen thousand, not one lakh sixty thousand', ['116000', '160000']],
    ['one hundred fifty thousand', ['150000']],
    ['two and a half kilos', ['2.5']],
    ['two point five kilos at one hundred ten', ['2.5', '110']],
    ['2 1/2 kilos at 110, 1½ kilos at 46', ['2.5', '110', '1.5', '46']],
    ['½ kg', ['0.5']],
    ['fifty and fifteen', ['50', '15']],
  ])('English: %s', (text, wanted) => expect(numbersOf(text)).toEqual(wanted));

  it.each([
    ['२५ बैग', ['25']],
    ['ढाई सौ रुपये', ['250']],
    ['डेढ़ हज़ार', ['1500']],
    ['साढ़े तीन सौ', ['350']],
    ['बारह सौ पचास', ['1250']],
    ['बारह हजार पचास', ['12050']],
    ['एक लाख सोलह हज़ार', ['116000']],
    ['दो सौ पाँच', ['205']],
    ['दो सौ पांच', ['205']],
    ['सात पैकेट, साठ पैकेट', ['7', '60']],
    ['पचास पेन भेज दो', ['50', '(2)']],
  ])('Hindi: %s', (text, wanted) => expect(numbersOf(text)).toEqual(wanted));

  it.each([
    ['ஆயிரத்து இருநூற்றைம்பது ரூபாய்', ['1250']],
    ['பன்னிரண்டாயிரத்து ஐம்பது', ['12050']],
    ['12 ஆயிரத்து 50', ['12050']],
    ['இருபத்தி அஞ்சு மூட்டை', ['25']],
    ['இருநூத்தி அஞ்சு', ['205']],
    ['முன்னூத்தி எண்பது', ['380']],
    ['முந்நூற்று எண்பது', ['380']],
    ['இருபத்திநான்கு பாக்கெட்', ['24']],
    ['ஒரு லட்சத்து பதினாறாயிரம்', ['116000']],
    ['ரெண்டரை கிலோ', ['2.5']],
    ['அறுபது பாக்கெட், எழுபது பாக்கெட்', ['60', '70']],
    ['ஒரு மூட்டை', ['(1)']],
  ])('Tamil: %s', (text, wanted) => expect(numbersOf(text)).toEqual(wanted));

  it('leaves the other words, with one word for the same thing in all letters', () => {
    expect(readHeard('₹250 for 5 கிலோ, G.S.T. 18%').words).toEqual(['rupees', 'for', 'kg', 'gst', 'percent']);
    expect(readHeard('18 प्रतिशत जीएसटी, 40 रुपये').words).toEqual(['percent', 'gst', 'rupees']);
  });
});

describe('the wanted numbers in the heard ones', () => {
  const fit = (wanted: number[], text: string) => fitNumbers(wanted, readHeard(text).numbers);

  it('counts what was heard, and what nobody said', () => {
    expect(fit([25, 40], '25 bags 40 kilos')).toEqual({ right: 2, madeUp: 0 });
    expect(fit([15, 50], '50 bags not 50')).toEqual({ right: 1, madeUp: 1 });
    expect(fit([25], '25 bags 7 kilos')).toEqual({ right: 1, madeUp: 1 });
    expect(fit([25, 40], '')).toEqual({ right: 0, madeUp: 0 });
  });

  it('wants them in their order, as a quantity belongs to what it stands beside', () => {
    expect(fit([25, 40], '40 bags 25 kilos')).toEqual({ right: 1, madeUp: 1 });
  });

  it('takes a number that was said in two parts', () => {
    expect(fit([1_250], 'twelve fifty rupees')).toEqual({ right: 1, madeUp: 0 });
    expect(fit([250], '2:50')).toEqual({ right: 1, madeUp: 0 });
    expect(fit([12_050], 'twelve fifty rupees').right).toBe(0);
  });

  it('counts a word that may be no number only where the number was said', () => {
    expect(fit([50], '50 पेन भेज दो')).toEqual({ right: 1, madeUp: 0 });
    expect(fit([2], 'दो पेन')).toEqual({ right: 1, madeUp: 0 });
  });
});
