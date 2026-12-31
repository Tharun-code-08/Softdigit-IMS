import { matchParty, matchProduct, namedBySound, partiesNamed, productsHinted, productsNamed, productsSounded, type ProductCandidate } from './name-matching';
import { soundKey, soundsAlike } from './sound';

const shop: ProductCandidate[] = [
  ['PEN01', 'Blue Pen'], ['PEN02', 'Black Pen'], ['RUL01', 'Steel Ruler'], ['COL10', 'Colgate Toothpaste 100g'], ['SPI-01', 'கடுகு'], ['VEG-02', 'தக்காளி'], ['VEG-01', 'வெங்காயம்'],
].map(([productCode, description]) => ({ id: productCode!, productCode: productCode!, description: description!, uom: 'pcs', gstRate: 0 }));
const parties = ['Kumar Agencies', 'Asha Stores', 'Anbu Milk', 'Sri Balaji Traders', 'Sri Balaji Trading Co'].map((name) => ({ id: name, name, gstin: null, phone: null }));

describe('words by their sound', () => {
  it.each([['blue', 'ब्लू', 'ப்ளூ'], ['pen', 'पेन', 'பென்'], ['kumar', 'कुमार', 'குமார்'], ['agencies', 'एजेंसीज़', 'ஏஜென்சீஸ்'], ['kadugu', 'कडुगु', 'கடுகு'], ['thakkali', 'थक्कलि', 'தக்காளி'], ['maggi', 'मैगी', 'மேகி']])('%s, %s and %s sound the same', (latin, hindi, tamil) => {
    expect([soundKey(hindi), soundKey(tamil)]).toEqual([soundKey(latin), soundKey(latin)]);
  });
  it('knows a hard g as well as a soft one', () => expect([soundsAlike('ginger', 'जिंजर'), soundsAlike('giri', 'கிரி')]).toEqual([true, true]));
  it('tells other words apart, and never compares two words of one script', () => {
    expect([soundsAlike('black', 'ब्लू'), soundsAlike('ruler', 'பென்'), soundsAlike('pen', 'pan')]).toEqual([false, false, false]);
  });
  it('finds a product written in other letters, as the closest one, to be checked', () => {
    for (const [said, wants] of [['ब्लू पेन', 'PEN01'], ['ப்ளூ பென்', 'PEN01'], ['kadugu', 'SPI-01'], ['thakkali', 'VEG-02'], ['vengayam', 'VEG-01']]) {
      const match = matchProduct({ name: said! }, shop, []);
      expect([said, match.productId, match.closest]).toEqual([said, null, wants]);
    }
    expect(matchProduct({ name: 'पेन' }, shop, []).closest).toBeUndefined();
  });
  it('finds a supplier written in other letters', () => {
    for (const said of ['कुमार एजेंसीज़', 'குமார் ஏஜென்சீஸ்', 'குமார் ஏஜென்சீஸிடம்']) {
      const match = matchParty({ name: said, gstin: null, phone: null }, parties);
      expect([said, match.id ?? match.onlyFit]).toEqual([said, 'Kumar Agencies']);
    }
  });
  it('finds what a message names, in any of these letters', () => {
    const sounded = (text: string) => productsSounded(text, shop).map((s) => [s.said, s.product.id]);
    expect(sounded('कुमार एजेंसीज़ से 40 ब्लू पेन मंगवाओ')).toEqual([['ब्लू पेन', 'PEN01']]);
    expect(sounded('kadugu stock evlo')).toEqual([['kadugu', 'SPI-01']]);
    expect([sounded('blue pen and கடுகு'), sounded('what is new today')]).toEqual([[], []]);
    // Never told as a fact: a sound leaves the vowels out.
    expect(productsNamed('कुमार एजेंसीज़ से 40 ब्लू पेन मंगवाओ', shop)).toEqual([]);
    expect([namedBySound('कुमार एजेंसीज़ से 40', 'Kumar Agencies'), namedBySound('order from kumar', 'Kumar Agencies')]).toEqual([true, false]);
    expect(productsNamed('good morning, what is new today?', shop)).toEqual([]);
    expect(partiesNamed('குமார் ஏஜென்சீஸிடம் 40 ப்ளூ பென் ஆர்டர் செய்', parties).map((p) => p.id)).toEqual(['Kumar Agencies']);
    expect(partiesNamed('Anbu Milk kitta 40 ltr FCM milk order podu', parties).map((p) => p.id)).toEqual(['Anbu Milk']);
    expect(partiesNamed('order from sri balaji', parties)).toHaveLength(2);
    expect(partiesNamed('5 ruler from Sri Balaji Traders', parties).map((p) => p.id)).toEqual(['Sri Balaji Traders']);
    expect(partiesNamed('milk stock and the store total', parties)).toEqual([]);
  });
  it('hints at a product by one word of its name, and not by a word that only asks', () => {
    const more = [...shop, ...[['MAG70', 'Maggi Noodles 70g'], ['CND01', 'Old Stock Candle']].map(([productCode, description]) => ({ id: productCode!, productCode: productCode!, description: description!, uom: 'pcs', gstRate: 0 }))];
    const hinted = (text: string) => productsHinted(text, more).map((p) => p.id);
    expect([hinted('மேகி எவ்வளவு இருக்கு'), hinted('maggi kitna bacha hai'), hinted('मैगी का स्टॉक')]).toEqual([['MAG70'], ['MAG70'], ['MAG70']]);
    expect(hinted('pen stock')).toEqual(['PEN01', 'PEN02']);
    // Named in full: said elsewhere.
    expect(hinted('blue pen')).toEqual(['PEN02']);
    expect([hinted('what is my total stock today'), hinted('good morning')]).toEqual([[], []]);
  });
});
