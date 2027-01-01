/**
 * What people read aloud to find out how well speech is heard in a shop. Thirty things a shop says, each in English, Hindi and
 * Tamil, and mixed with English the way people speak (half of them with Tamil, half with Hindi). Ten questions, ten orders and
 * ten with numbers that sound alike (15 and 50, सात and साठ, அறுபது and எழுபது).
 *
 * The same goods, people and numbers stand in every language, so the languages can be compared. People and amounts are made up.
 * Numbers are written as figures: each reader says them their own way. The sheet for the readers is docs/voice-trial-sheet.md.
 */
export const SETS = {
  en: { name: 'English', language: 'en-IN' },
  hi: { name: 'Hindi', language: 'hi-IN' },
  ta: { name: 'Tamil', language: 'ta-IN' },
  mh: { name: 'Hindi + English', language: 'hi-IN' },
  mt: { name: 'Tamil + English', language: 'ta-IN' },
} as const;
export type SetCode = keyof typeof SETS;

/** The goods of the made-up shop, as its product list has them: brands and English trade names in English letters, the rest as said. */
export const PRODUCTS = {
  sugar: { en: 'Sugar', hi: 'चीनी', ta: 'சர்க்கரை' },
  basmati: { en: 'Basmati Rice', hi: 'बासमती चावल', ta: 'பாஸ்மதி அரிசி' },
  ponni: { en: 'Ponni Rice', hi: 'पोन्नी चावल', ta: 'பொன்னி அரிசி' },
  toorDal: { en: 'Toor Dal', hi: 'तूर दाल', ta: 'துவரம் பருப்பு' },
  chanaDal: { en: 'Chana Dal', hi: 'चना दाल', ta: 'கடலை பருப்பு' },
  groundnutOil: { en: 'Groundnut Oil', hi: 'मूंगफली तेल', ta: 'கடலை எண்ணெய்' },
  coconutOil: { en: 'Coconut Oil', hi: 'नारियल तेल', ta: 'தேங்காய் எண்ணெய்' },
  wheatFlour: { en: 'Wheat Flour', hi: 'आटा', ta: 'கோதுமை மாவு' },
  salt: { en: 'Salt', hi: 'नमक', ta: 'உப்பு' },
  milkPowder: { en: 'Milk Powder', hi: 'दूध पाउडर', ta: 'பால் பவுடர்' },
  washingPowder: { en: 'Washing Powder', hi: 'वाशिंग पाउडर', ta: 'வாஷிங் பவுடர்' },
  soap: { en: 'Soap', hi: 'साबुन', ta: 'சோப்பு' },
  steelPlate: { en: 'Steel Plate', hi: 'स्टील प्लेट', ta: 'ஸ்டீல் தட்டு' },
  steelSpoon: { en: 'Steel Spoon', hi: 'स्टील चम्मच', ta: 'ஸ்டீல் ஸ்பூன்' },
  bluePen: { en: 'Blue Pen', hi: 'Blue Pen', ta: 'Blue Pen' },
  blackPen: { en: 'Black Pen', hi: 'Black Pen', ta: 'Black Pen' },
  notebook: { en: 'Notebook', hi: 'Notebook', ta: 'Notebook' },
  cement: { en: 'Cement', hi: 'Cement', ta: 'Cement' },
  maggi: { en: 'Maggi Noodles', hi: 'Maggi Noodles', ta: 'Maggi Noodles' },
  colgate: { en: 'Colgate Toothpaste', hi: 'Colgate Toothpaste', ta: 'Colgate Toothpaste' },
} as const;
export type ProductId = keyof typeof PRODUCTS;

/**
 * The customers and suppliers, in English letters in the shop's list whatever language is spoken. Two nobody speaks of are there so
 * that "Agencies" or "Sons" alone names nobody.
 */
export const PARTIES = {
  kumar: 'Kumar Agencies',
  murugan: 'Murugan Traders',
  balaji: 'Balaji Traders',
  asha: 'Asha Stores',
  ganesh: 'Ganesh Stores',
  selvam: 'Selvam and Sons',
  ravi: 'Ravi Agencies',
  prakash: 'Prakash and Sons',
} as const;
export type PartyId = keyof typeof PARTIES;

type Said = {
  /** Every number of the sentence, in the order of the English one. */
  numbers: number[];
  products: ProductId[];
  party?: PartyId;
  en: string;
  hi: string;
  ta: string;
} & ({ mt: string; mh?: undefined } | { mh: string; mt?: undefined });

export const SAID: readonly Said[] = [
  // Questions
  {
    numbers: [], products: ['sugar'],
    en: 'How much sugar is left?',
    hi: 'चीनी कितनी बची है?',
    ta: 'சர்க்கரை எவ்வளவு இருக்கு?',
    mt: 'Sugar stock எவ்வளவு இருக்கு?',
  },
  {
    numbers: [], products: ['cement'],
    en: 'How many bags of cement do we have in the main shop?',
    hi: 'मेन दुकान में सीमेंट के कितने बैग हैं?',
    ta: 'மெயின் கடையில சிமெண்ட் எத்தனை மூட்டை இருக்கு?',
    mt: 'Main shop-ல cement எத்தனை bag இருக்கு?',
  },
  {
    numbers: [5], products: ['basmati'],
    en: 'What is the price of 5 kilos of basmati rice?',
    hi: '5 किलो बासमती चावल का दाम क्या है?',
    ta: '5 கிலோ பாஸ்மதி அரிசி விலை என்ன?',
    mt: '5 kilo basmati rice price என்ன?',
  },
  {
    numbers: [], products: [], party: 'asha',
    en: 'How much does Asha Stores owe us?',
    hi: 'आशा स्टोर्स का कितना बाकी है?',
    ta: 'ஆஷா ஸ்டோர்ஸ் எவ்வளவு பாக்கி வச்சிருக்காங்க?',
    mt: 'Asha Stores balance எவ்வளவு இருக்கு?',
  },
  {
    numbers: [5_000], products: [], party: 'kumar',
    en: 'Show me the bills of Kumar Agencies above 5,000 rupees.',
    hi: 'कुमार एजेंसीज़ के 5,000 रुपये से ऊपर के बिल दिखाओ।',
    ta: 'குமார் ஏஜென்சீஸ் 5,000 ரூபாய்க்கு மேல இருக்கிற பில் காட்டு.',
    mt: 'Kumar Agencies bill 5,000 rupees-க்கு மேல இருக்கிறத காட்டு.',
  },
  {
    numbers: [], products: ['maggi'],
    en: 'Is Maggi noodles low in stock?',
    hi: 'मैगी नूडल्स का स्टॉक कम है क्या?',
    ta: 'மேகி நூடுல்ஸ் ஸ்டாக் கம்மியா இருக்கா?',
    mh: 'Maggi noodles का stock low है क्या?',
  },
  {
    numbers: [7], products: ['toorDal'],
    en: 'How much toor dal did we sell in the last 7 days?',
    hi: 'पिछले 7 दिन में तूर दाल कितनी बिकी?',
    ta: 'கடந்த 7 நாள்ல துவரம் பருப்பு எவ்வளவு வித்தோம்?',
    mh: 'Last 7 days में toor dal कितना sale हुआ?',
  },
  {
    numbers: [30], products: [],
    en: 'Which customers have not paid for 30 days?',
    hi: 'किन ग्राहकों ने 30 दिन से पैसे नहीं दिए?',
    ta: '30 நாளா பணம் தராத கஸ்டமர் யார் யார்?',
    mh: '30 days से किस customer का payment नहीं आया?',
  },
  {
    numbers: [], products: ['coconutOil'],
    en: 'What GST do we charge on coconut oil?',
    hi: 'नारियल तेल पर कितना जीएसटी लगता है?',
    ta: 'தேங்காய் எண்ணெய் மேல எவ்வளவு ஜிஎஸ்டி போடணும்?',
    mh: 'Coconut oil पर कितना GST लगता है?',
  },
  {
    numbers: [], products: [], party: 'balaji',
    en: 'Has the order from Balaji Traders come?',
    hi: 'बालाजी ट्रेडर्स का ऑर्डर आ गया क्या?',
    ta: 'பாலாஜி ட்ரேடர்ஸ் ஆர்டர் வந்துடுச்சா?',
    mh: 'Balaji Traders का order आ गया क्या?',
  },
  // Orders, bills and goods
  {
    numbers: [25, 40], products: ['sugar', 'toorDal'], party: 'kumar',
    en: 'Order 25 bags of sugar and 40 kilos of toor dal from Kumar Agencies.',
    hi: 'कुमार एजेंसीज़ से 25 बैग चीनी और 40 किलो तूर दाल मंगवाओ।',
    ta: 'குமார் ஏஜென்சீஸ் கிட்ட 25 மூட்டை சர்க்கரை, 40 கிலோ துவரம் பருப்பு ஆர்டர் போடு.',
    mt: 'Kumar Agencies கிட்ட 25 bag sugar, 40 kilo toor dal order போடு.',
  },
  {
    numbers: [10, 95, 6, 58], products: ['basmati', 'colgate'], party: 'ganesh',
    en: 'Make a bill for Ganesh Stores: 10 kilos of basmati rice at 95 rupees, 6 Colgate toothpaste at 58 rupees.',
    hi: 'गणेश स्टोर्स का बिल बनाओ, 10 किलो बासमती चावल 95 रुपये, 6 कोलगेट टूथपेस्ट 58 रुपये।',
    ta: 'கணேஷ் ஸ்டோர்ஸ்க்கு பில் போடு, 10 கிலோ பாஸ்மதி அரிசி 95 ரூபாய், 6 கோல்கேட் டூத்பேஸ்ட் 58 ரூபாய்.',
    mt: 'Ganesh Stores-க்கு bill போடு, 10 kilo basmati rice 95 rupees, 6 Colgate toothpaste 58 rupees.',
  },
  {
    numbers: [12, 30], products: ['soap', 'washingPowder'], party: 'murugan',
    en: 'We received 12 boxes of soap and 30 packets of washing powder from Murugan Traders.',
    hi: 'मुरुगन ट्रेडर्स से 12 डिब्बे साबुन और 30 पैकेट वाशिंग पाउडर आ गए।',
    ta: 'முருகன் ட்ரேடர்ஸ் கிட்ட இருந்து 12 பெட்டி சோப்பு, 30 பாக்கெட் வாஷிங் பவுடர் வந்துடுச்சு.',
    mt: 'Murugan Traders கிட்ட இருந்து 12 box soap, 30 packet washing powder வந்தாச்சு.',
  },
  {
    numbers: [3, 5, 4], products: ['groundnutOil', 'wheatFlour', 'salt'], party: 'asha',
    en: 'Sell 3 litres of groundnut oil, 5 kilos of wheat flour and 4 packets of salt to Asha Stores.',
    hi: 'आशा स्टोर्स को 3 लीटर मूंगफली तेल, 5 किलो आटा और 4 पैकेट नमक दे दीजिए।',
    ta: 'ஆஷா ஸ்டோர்ஸ்க்கு 3 லிட்டர் கடலை எண்ணெய், 5 கிலோ கோதுமை மாவு, 4 பாக்கெட் உப்பு குடுங்க.',
    mt: 'Asha Stores-க்கு 3 litre groundnut oil, 5 kilo wheat flour, 4 packet salt குடுங்க.',
  },
  {
    numbers: [20, 35, 60], products: ['bluePen', 'blackPen', 'notebook'], party: 'selvam',
    en: 'Order 20 blue pens, 35 black pens and 60 notebooks from Selvam and Sons.',
    hi: 'सेल्वम एंड संस से 20 ब्लू पेन, 35 ब्लैक पेन और 60 नोटबुक मंगवाओ।',
    ta: 'செல்வம் அண்ட் சன்ஸ் கிட்ட 20 ப்ளூ பென், 35 பிளாக் பென், 60 நோட்புக் ஆர்டர் போடு.',
    mt: 'Selvam and Sons கிட்ட 20 blue pen, 35 black pen, 60 notebook order போடு.',
  },
  {
    numbers: [15, 8], products: ['ponni', 'coconutOil'],
    en: 'Move 15 bags of ponni rice and 8 tins of coconut oil to the other shop.',
    hi: '15 बैग पोन्नी चावल और 8 टिन नारियल तेल दूसरी दुकान में भेजो।',
    ta: '15 மூட்டை பொன்னி அரிசி, 8 டின் தேங்காய் எண்ணெய் அடுத்த கடைக்கு அனுப்பு.',
    mh: '15 bag ponni rice और 8 tin coconut oil दूसरी shop में भेजो।',
  },
  {
    numbers: [50, 380, 18], products: ['cement'], party: 'murugan',
    en: 'Make a GST bill for Murugan Traders: 50 bags of cement at 380 rupees, with 18 percent GST.',
    hi: 'मुरुगन ट्रेडर्स का जीएसटी बिल बनाओ, 50 बैग सीमेंट 380 रुपये, 18 प्रतिशत जीएसटी।',
    ta: 'முருகன் ட்ரேடர்ஸ்க்கு ஜிஎஸ்டி பில் போடு, 50 மூட்டை சிமெண்ட் 380 ரூபாய், 18 சதவீதம் ஜிஎஸ்டி.',
    mh: 'Murugan Traders का GST bill बनाओ, 50 bag cement 380 rupees, 18 percent GST.',
  },
  {
    numbers: [24, 36, 12], products: ['maggi', 'soap', 'colgate'], party: 'balaji',
    en: 'Order 24 Maggi noodles, 36 soaps and 12 Colgate toothpaste from Balaji Traders.',
    hi: 'बालाजी ट्रेडर्स से 24 मैगी नूडल्स, 36 साबुन और 12 कोलगेट टूथपेस्ट मंगवाओ।',
    ta: 'பாலாஜி ட்ரேடர்ஸ் கிட்ட 24 மேகி நூடுல்ஸ், 36 சோப்பு, 12 கோல்கேட் டூத்பேஸ்ட் ஆர்டர் போடு.',
    mh: 'Balaji Traders से 24 Maggi noodles, 36 soap और 12 Colgate toothpaste order करो।',
  },
  {
    numbers: [2.5, 110, 1.5, 46], products: ['chanaDal', 'sugar'],
    en: 'We sold 2.5 kilos of chana dal at 110 rupees and 1.5 kilos of sugar at 46 rupees.',
    hi: '2.5 किलो चना दाल 110 रुपये और 1.5 किलो चीनी 46 रुपये में बेची।',
    ta: '2.5 கிலோ கடலை பருப்பு 110 ரூபாய், 1.5 கிலோ சர்க்கரை 46 ரூபாய்னு வித்தோம்.',
    mh: '2.5 kilo chana dal 110 rupees और 1.5 kilo sugar 46 rupees में sale हुआ।',
  },
  {
    numbers: [6, 9], products: ['steelPlate', 'steelSpoon'], party: 'selvam',
    en: 'Return 6 steel plates and 9 steel spoons to Selvam and Sons, they are damaged.',
    hi: 'सेल्वम एंड संस को 6 स्टील प्लेट और 9 स्टील चम्मच वापस करो, टूटे हुए हैं।',
    ta: 'செல்வம் அண்ட் சன்ஸ்க்கு 6 ஸ்டீல் தட்டு, 9 ஸ்டீல் ஸ்பூன் திருப்பி அனுப்பு, உடைஞ்சு போச்சு.',
    mh: 'Selvam and Sons को 6 steel plate और 9 steel spoon return करो, damage है।',
  },
  // Numbers that sound alike
  {
    numbers: [15, 50], products: ['sugar'],
    en: 'Send 15 bags of sugar, not 50.',
    hi: '15 बैग चीनी भेजो, 50 नहीं।',
    ta: '15 மூட்டை சர்க்கரை அனுப்பு, 50 இல்ல.',
    mt: '15 bag sugar அனுப்பு, 50 இல்ல.',
  },
  {
    numbers: [1_250, 12_050], products: ['ponni'],
    en: 'The bill for ponni rice is 1,250 rupees, not 12,050.',
    hi: 'पोन्नी चावल का बिल 1,250 रुपये है, 12,050 नहीं।',
    ta: 'பொன்னி அரிசி பில் 1,250 ரூபாய், 12,050 இல்ல.',
    mt: 'Ponni rice bill 1,250 rupees, 12,050 இல்ல.',
  },
  {
    numbers: [13, 30], products: ['bluePen'],
    en: 'Change the price of blue pen from 13 rupees to 30 rupees.',
    hi: 'ब्लू पेन का दाम 13 रुपये से 30 रुपये करो।',
    ta: 'ப்ளூ பென் விலை 13 ரூபாய்ல இருந்து 30 ரூபாய் ஆக்கு.',
    mt: 'Blue pen price 13 rupees-ல இருந்து 30 rupees ஆக்கு.',
  },
  {
    numbers: [60, 7, 70], products: ['milkPowder'],
    en: '60 packets of milk powder came, 7 are damaged, 70 were ordered.',
    hi: 'दूध पाउडर के 60 पैकेट आए, 7 खराब हैं, 70 मंगवाए थे।',
    ta: 'பால் பவுடர் 60 பாக்கெட் வந்துச்சு, 7 டேமேஜ், 70 ஆர்டர் போட்டோம்.',
    mt: 'Milk powder 60 packet வந்துச்சு, 7 damage, 70 order போட்டோம்.',
  },
  {
    numbers: [250, 205], products: ['coconutOil', 'groundnutOil'],
    en: 'Coconut oil is 250 rupees and groundnut oil is 205 rupees.',
    hi: 'नारियल तेल 250 रुपये और मूंगफली तेल 205 रुपये का है।',
    ta: 'தேங்காய் எண்ணெய் 250 ரூபாய், கடலை எண்ணெய் 205 ரூபாய் தான்.',
    mt: 'Coconut oil 250 rupees ஆச்சு, groundnut oil 205 rupees தான்.',
  },
  {
    numbers: [15_000, 1_500], products: [], party: 'balaji',
    en: 'Balaji Traders paid 15,000 rupees, 1,500 rupees is left.',
    hi: 'बालाजी ट्रेडर्स ने 15,000 रुपये दिए, 1,500 रुपये बाकी हैं।',
    ta: 'பாலாஜி ட்ரேடர்ஸ் 15,000 ரூபாய் குடுத்தாங்க, 1,500 ரூபாய் பாக்கி.',
    mh: 'Balaji Traders ने 15,000 rupees pay किया, 1,500 rupees balance है।',
  },
  {
    numbers: [14, 40, 18], products: ['wheatFlour', 'cement', 'soap'],
    en: 'Order 14 bags of wheat flour, 40 bags of cement and 18 boxes of soap.',
    hi: '14 बैग आटा, 40 बैग सीमेंट और 18 डिब्बे साबुन मंगवाओ।',
    ta: '14 மூட்டை கோதுமை மாவு, 40 மூட்டை சிமெண்ட், 18 பெட்டி சோப்பு ஆர்டர் போடு.',
    mh: '14 bag wheat flour, 40 bag cement और 18 box soap order करो।',
  },
  {
    numbers: [5, 18, 80], products: ['toorDal', 'washingPowder'],
    en: 'Toor dal has 5 percent GST, washing powder has 18 percent, not 80.',
    hi: 'तूर दाल पर 5 प्रतिशत जीएसटी है, वाशिंग पाउडर पर 18 प्रतिशत, 80 नहीं।',
    ta: 'துவரம் பருப்பு 5 சதவீதம் ஜிஎஸ்டி, வாஷிங் பவுடர் 18 சதவீதம், 80 இல்ல.',
    mh: 'Toor dal पर 5 percent GST है, washing powder पर 18 percent, 80 नहीं।',
  },
  {
    numbers: [25, 35, 53], products: ['notebook', 'blackPen'],
    en: 'We counted 25 notebooks and 35 black pens, but the list says 53.',
    hi: 'गिनती में 25 नोटबुक और 35 ब्लैक पेन हैं, लिस्ट में 53 लिखा है।',
    ta: 'எண்ணி பார்த்தோம், 25 நோட்புக், 35 பிளாக் பென், லிஸ்ட்ல 53 இருக்கு.',
    mh: 'Counting में 25 notebook और 35 black pen हैं, list में 53 लिखा है।',
  },
  {
    numbers: [116_000, 160_000], products: [], party: 'ganesh',
    en: 'Ganesh Stores has to pay 1,16,000 rupees, not 1,60,000.',
    hi: 'गणेश स्टोर्स को 1,16,000 रुपये देने हैं, 1,60,000 नहीं।',
    ta: 'கணேஷ் ஸ்டோர்ஸ் 1,16,000 ரூபாய் தரணும், 1,60,000 இல்ல.',
    mh: 'Ganesh Stores को 1,16,000 rupees देने हैं, 1,60,000 नहीं।',
  },
];

export type Sentence = { /** "ta-07": the set and the place on the sheet. */ id: string; set: SetCode; text: string; products: readonly ProductId[]; party?: PartyId };

/** Every sentence of the sheet, set by set. */
export const SENTENCES: readonly Sentence[] = (Object.keys(SETS) as SetCode[]).flatMap((set) =>
  SAID.flatMap((said, at) => {
    const text = said[set];
    return text ? [{ id: `${set}-${String(at + 1).padStart(2, '0')}`, set, text, products: said.products, ...(said.party ? { party: said.party } : {}) }] : [];
  }),
);
