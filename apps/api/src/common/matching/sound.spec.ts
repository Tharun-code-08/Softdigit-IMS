import { matchParty, matchProduct, namedBySound, partiesNamed, productsHinted, productsNamed, productsSounded, type ProductCandidate } from './name-matching';
import { isCommonWord, mayName, soundKey, soundsAlike } from './sound';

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

describe('a message that names nobody', () => {
  const people = (...names: string[]) => names.map((name) => ({ id: name, name, gstin: null, phone: null }));
  const latin = people('Mohan', 'Meena Traders', 'Mani Store', 'Asha', 'Usha Stores', 'Ali', 'Anita', 'Bala', 'Kiran', 'Ketan', 'Vinod', 'Suman', 'Radha', 'Geeta', 'Pooja', 'Kala');
  const indic = people('मीना', 'மீனா ஸ்டோர்ஸ்', 'மோகன்', 'ஆஷா', 'मोहन', 'கலா', 'राधा');
  const names = (text: string, on: typeof latin) => partiesNamed(text, on).map((p) => p.name);

  it.each([
    'दुकान में कितना माल है',
    'मैंने आज कितने पेन बेचे',
    'इस महीने का बिल बता दो',
    'सामान भेजना है, रात तक करना',
    'வேலை ஆச்சு',
    'எல்லா கடை விலை என்ன',
    'நாளைக்கு அனுப்ப வேண்டும்',
    'இந்த மாசம் பில் எத்தனை',
  ])('has words that sound like names, and names nobody: %s', (text) => {
    expect(names(text, latin)).toEqual([]);
  });

  it.each(['dukaan mein kitna maal hai', 'aaj kal ka bill', 'velai aachu', 'raat tak bhej do'])('nor does it in English letters, with names kept in others: %s', (text) => {
    expect(names(text, indic)).toEqual([]);
  });

  it('still finds who is named, among the same words', () => {
    for (const [text, name] of [
      ['मोहन को 10 पेन भेजो', 'Mohan'],
      ['मीना से कितना लेना है', 'Meena Traders'],
      ['आशा का बिल बना दो', 'Asha'],
      ['किरण को माल देना है', 'Kiran'],
      ['ஆஷா பில் என்ன ஆச்சு', 'Asha'],
      ['மீனா கடன் எவ்வளவு', 'Meena Traders'],
      ['மணி கடைக்கு அனுப்பு', 'Mani Store'],
      ['பாலாவுக்கு இல்ல, கலா வேணும்', 'Kala'],
      ['வினோத் கடைக்கு 5 பேனா வேண்டும்', 'Vinod'],
    ]) expect([text, names(text!, latin)]).toEqual([text, [name]]);
    for (const [text, name] of [['meena ka bill', 'मीना'], ['mohan ko bhejo', 'मोहन'], ['asha kitta kekanum', 'ஆஷா'], ['radha ka udhaar', 'राधा']]) expect(names(text!, indic)).toContain(name);
  });

  it('takes a common word for a name when it is written just like it', () => {
    expect(names('send 5 pens to Main', people('Main'))).toEqual(['Main']);
  });

  it('does not hint at products for them either', () => {
    const minis = [['MIN1', 'Mini Fan'], ['BAL1', 'Bala Oil']].map(([productCode, description]) => ({ id: productCode!, productCode: productCode!, description: description!, uom: 'pcs', gstRate: 0 }));
    expect(productsHinted('दुकान में क्या है, बिल बताओ', minis)).toEqual([]);
    expect(productsHinted('मिनी का स्टॉक', minis).map((p) => p.id)).toEqual(['MIN1']);
  });
});

describe('a common word that is also something sold', () => {
  const goods = [['Butter Naan'], ['Safety Pin'], ['Plastic Chair'], ['Soap Bar'], ['சாரி'], ['கடாய்'], ['खाता']].map(([description], i) => ({ id: `g${i}`, productCode: `G${i}`, description: description!, uom: 'pcs', gstRate: 0 }));
  const hinted = (text: string) => productsHinted(text, goods).map((p) => p.description);

  it.each([
    ['5 நான் வேணும்', 'Butter Naan'],
    ['பின் 10 பாக்கெட்', 'Safety Pin'],
    ['சேர் 4', 'Plastic Chair'],
    ['பார் 5', 'Soap Bar'],
    ['sari 3 venum', 'சாரி'],
    ['kadai 2', 'கடாய்'],
    ['khata 1', 'खाता'],
  ])('is still found among the goods: %s', (text, name) => expect(hinted(text)).toContain(name));

  it('names no person', () => {
    const people = [{ id: 'p', name: 'கீதா', gstin: null, phone: null }, { id: 'q', name: 'Nina', gstin: null, phone: null }];
    expect(partiesNamed('kadai bill evlo', people)).toEqual([]);
    expect(partiesNamed('நான் என்ன வாங்கணும்', people)).toEqual([]);
  });
});

describe('a word of a message and a word of a name', () => {
  it.each([
    ['मोहन', 'mohan'], ['मीना', 'meena'], ['आशा', 'asha'], ['ஆஷா', 'asha'], ['ரவி', 'ravi'], ['ரவியை', 'ravi'], ['ராமை', 'ram'], ['ராம்', 'ram'], ['राम', 'rama'], ['शिव', 'shiva'], ['சிவா', 'siva'], ['देवी', 'devi'],
    ['ராஜு', 'raju'], ['मेहता', 'mehta'], ['जॉन', 'john'], ['பால்', 'paul'], ['मेरी', 'mary'], ['பிள்ளை', 'pillai'], ['पिल्लई', 'pillai'], ['अली', 'ali'], ['உஷா', 'usha'], ['தாஸ்', 'das'], ['குமாரிடம்', 'kumar'], ['பென்', 'pen'], ['मैगी', 'maggi'],
  ])('%s is %s', (said, name) => expect(mayName(said, name)).toBe(true));

  // None of these is on the list: with two sounds, the vowels at the ends and the h tell them apart.
  it.each([['पेन', 'banu'], ['कृपया', 'gopi'], ['பேனா', 'bhanu'], ['மனே', 'mohan'], ['मन', 'mohan'], ['उषा', 'asha'], ['आशा', 'usha'], ['बोरी', 'priya']])('%s is not %s', (said, name) => {
    expect([isCommonWord(said), soundsAlike(said, name), mayName(said, name)]).toEqual([false, true, false]);
  });

  it('keeps every name that is also a word off the list', () => {
    for (const name of ['मेरी', 'அஞ்சு', 'மணி', 'அன்பு', 'आशा', 'das', 'anju', 'bina', 'mani', 'kala', 'mala', 'asha', 'anna', 'paul']) expect([name, isCommonWord(name)]).toEqual([name, false]);
  });
});
