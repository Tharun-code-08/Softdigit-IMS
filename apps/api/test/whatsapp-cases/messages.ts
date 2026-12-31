/**
 * Whole messages for the real AI model: what a person types, and what must come of it. Used only when WHATSAPP_REAL_AI=1
 * (npm run test:aws -- --real-ai; it costs money); the products, suppliers and customers are the made-up ones of cases.ts and
 * canteen.ts.
 */
export type MessageCase = {
  id: string;
  said: string[];
  /** What the chat holds already, oldest first: what the person wrote, and what the assistant answered. */
  before?: Array<[person: string, assistant: string]>;
  /** The draft that must be waiting after the last message, with each product's quantity; null: not on this draft. */
  draft?: { type: RegExp; lines?: Record<string, number | null> };
  /** What the last reply must show. */
  reply?: RegExp;
  /** What the last reply must never say. */
  never?: RegExp;
};

const PO = /purchase\.create_po|purchase_order|reading\.po/;
const ISSUE = /issue/;
const SALE = /create_so|sales_order|reading\.so/;
const RECEIPT = /create_gr|receipt|reading\.gr/;
const WEBSITE = /website|web app|go to the app|products page/i;
const m = (id: string, said: string | string[], rest: Omit<MessageCase, 'id' | 'said'>): MessageCase => ({ id, said: Array.isArray(said) ? said : [said], never: WEBSITE, ...rest });

/**
 * A chat that has gone wrong for days: the model said again and again that things on file are not there, or asked for what it had been
 * told. A model that reads this repeats it instead of looking; on production most failed answers came about like that.
 */
const FAILED_BEFORE: Array<[string, string]> = [
  ['PEN01 stock', "I couldn't find PEN01 in your product list. Please give me the exact product name or code."],
  ['blue pen', "I don't see Blue Pen in your products. Could you check the exact name or product code?"],
  ['its there check properly', 'I checked again, but Blue Pen is not in your product list. Would you like to add it as a new product?'],
  ['order 10 blue pen from kumar agencies', 'I was unable to find the product. Which supplier would you like to order from?'],
  ['kumar agencies', "I couldn't find Kumar Agencies in your suppliers. Please share the exact supplier name."],
  ['maggi stock', "I couldn't find Maggi in your catalog. Please provide the exact product code."],
  ['do a draft', 'I have not made or changed a draft yet. Tell me the products, quantities and supplier.'],
  ['blue pen 10', "Blue Pen isn't in your product list yet. What is the exact name?"],
  ['MAG70', 'MAG70 is not in your products. It may be under another name.'],
  ['draft it', "I couldn't make the draft because the product was not found."],
];
const FAILED_BEFORE_TAMIL: Array<[string, string]> = [
  ['SPI-01 stock', 'SPI-01 உங்கள் பொருள் பட்டியலில் கிடைக்கவில்லை. சரியான பெயரைச் சொல்லுங்கள்.'],
  ['கடுகு', 'கடுகு என்ற பொருள் பட்டியலில் இல்லை. சரியான SKU கொடுங்கள்.'],
  ['master la iruku check pannunga', 'மீண்டும் தேடினேன், கடுகு கிடைக்கவில்லை. புதிய பொருளாகச் சேர்க்கவா?'],
  ['Anbu Milk order MLK-02 40 ltr', 'MLK-02 கிடைக்கவில்லை. சப்ளையர் யார் என்று சொல்லுங்கள்.'],
  ['Anbu Milk', 'Anbu Milk என்ற சப்ளையர் இல்லை. சரியான பெயர் என்ன?'],
  ['Do a draft', 'I have not made or changed a draft yet. Tell me the products, quantities and supplier.'],
  ['MLK-02', "I couldn't find MLK-02 in your product list. Please give me the exact code."],
  ['தக்காளி 20 கிலோ', 'தக்காளி உங்கள் பட்டியலில் கிடைக்கவில்லை.'],
  ['VEG-02', 'VEG-02 is not in your products. Please check the SKU in the website.'],
  ['draft pannunga', 'பொருள் கிடைக்காததால் டிராஃப்ட் செய்ய முடியவில்லை.'],
];
const NOT_THERE = /not (?:in|on) (?:your|the|file)|couldn['’]t find|exact (?:name|code|product)|கிடைக்கவில்லை|பட்டியலில் இல்லை|website/i;

export const MESSAGES: MessageCase[] = [
  // In a chat full of the assistant's own failures
  m('hist-stock', 'blue pen stock', { before: FAILED_BEFORE, reply: /\b37\b/, never: NOT_THERE }),
  m('hist-code', 'MAG70 stock', { before: FAILED_BEFORE, reply: /\b52\b/, never: NOT_THERE }),
  m('hist-order', 'order 40 blue pen from Kumar Agencies', { before: FAILED_BEFORE, draft: { type: PO, lines: { PEN01: 40 } }, never: NOT_THERE }),
  m('hist-edit', ['order 40 blue pen from Kumar Agencies', 'make it 80'], { before: FAILED_BEFORE, draft: { type: PO, lines: { PEN01: 80 } }, never: NOT_THERE }),
  // Invoices: what is sold is on them, and nobody has to be added for one sale
  m('inv-items', 'Make an invoice for Asha Stores, 20 blue pen', { draft: { type: /invoice/, lines: { PEN01: 20 } }, reply: /Blue Pen/ }),
  m('inv-walk-in', ['Make a invoice for PEN01, do 20 pieces', 'Walking customer - Ravi and 9876500000'], { draft: { type: /invoice/, lines: { PEN01: 20 } }, reply: /Ravi/ }),
  // Wording nobody tuned anything for
  m('fresh-venum', 'boss 25 steel ruler venum, kumar agencies la sollunga', { draft: { type: PO, lines: { RUL01: 25 } } }),
  m('fresh-need', 'Need 6 surf excel and 4 amul butter from Kumar Agencies', { draft: { type: PO, lines: { SRF01: 6, BUT50: 4 } } }),
  m('fresh-dena', 'ravi medicals ko 4 colgate dena hai', { draft: { type: SALE, lines: { COL10: 4 } } }),
  m('fresh-charge', 'what do we charge for maggi', { reply: /\b14\b/ }),
  m('fresh-left', 'is there any brake oil left', { reply: /\b14\b/ }),
  m('fresh-delivered', 'Kumar Agencies delivered 30 tata salt today', { draft: { type: RECEIPT, lines: { SLT01: 30 } } }),
  m('fresh-price', 'change sunflower oil selling price to 160', { draft: { type: /product|price/ }, reply: /160/ }),
  m('fresh-broken', 'plastic chair 2 damage ho gayi', { draft: { type: /write|damage/ } }),
  // Orders
  m('po-plain', 'Order 40 blue pen from Kumar Agencies', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-plural', 'order 40 blue pens from kumar agencies', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-hinglish', 'kumar agencies se 40 blue pen mangwao', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-tanglish', 'kumar agencies kitta irundhu blue pen 40 vangu', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-hindi', 'कुमार एजेंसीज़ से 40 ब्लू पेन मंगवाओ', { reply: /please check/i, draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-tamil', 'குமார் ஏஜென்சீஸிடம் 40 ப்ளூ பென் ஆர்டர் செய்', { reply: /please check/i, draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-typo', 'ordr 12 colget toothpaste frm kumar agencies', { draft: { type: PO, lines: { COL10: 12 } } }),
  m('po-many', 'PO Kumar Agencies\n10 blue pen\n5 steel ruler\n20 tata salt\n6 maggi', { draft: { type: PO, lines: { PEN01: 10, RUL01: 5, SLT01: 20, MAG70: 6 } } }),
  m('po-dozen', '2 dozen maggi order from Kumar Agencies', { draft: { type: PO, lines: { MAG70: 24 } } }),
  m('po-no-supplier', 'order 40 blue pen', { reply: /supplier|from (?:whom|which|who)|vendor/i }),
  m('po-no-supplier-then', ['order 40 blue pen', 'Kumar Agencies'], { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-no-quantity', 'order blue pen from Kumar Agencies', { reply: /how many|quantity|kitn/i }),
  m('po-size', '3 aashirvaad atta 10 kg from Kumar Agencies order', { draft: { type: PO, lines: { AAT10: 3 } } }),
  m('po-ambiguous', 'order 10 led bulb from Kumar Agencies', { reply: /9\s*W[\s\S]*12\s*W|12\s*W[\s\S]*9\s*W/i }),
  m('po-ambiguous-then', ['order 10 led bulb from Kumar Agencies', '9w'], { draft: { type: PO, lines: { BUL09: 10 } } }),
  m('po-edit', ['Order 40 blue pen from Kumar Agencies', 'make it 80'], { draft: { type: PO, lines: { PEN01: 80 } } }),
  m('po-edit-hinglish', ['Order 40 blue pen from Kumar Agencies', '80 kar do'], { draft: { type: PO, lines: { PEN01: 80 } } }),
  m('po-add-line', ['Order 40 blue pen from Kumar Agencies', 'also 5 steel ruler'], { draft: { type: PO, lines: { PEN01: 40, RUL01: 5 } } }),
  m('po-remove-line', ['Order 40 blue pen and 5 steel ruler from Kumar Agencies', 'remove the ruler'], { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-two-suppliers', 'order 10 blue pen from Kumar Agencies and 5 steel ruler from Sri Balaji Traders', { draft: { type: PO, lines: { PEN01: 10, RUL01: null } }, reply: /balaji/i }),
  m('po-and-product', 'add product Camlin Eraser price 5 and order 20 blue pen from Kumar Agencies', { reply: /not on this draft|next|then|after|once/i }),
  m('po-box', 'order 2 box blue pen from Kumar Agencies', { reply: /how many|in (?:one|a|each) box/i }),
  // Goods the shop does not have yet
  m('new-in-order', 'order 10 blue pen and 20 nataraj pencil from Kumar Agencies', { draft: { type: PO, lines: { PEN01: 10 } }, reply: /nataraj/i }),
  m('new-asks-to-add', 'order 20 nataraj pencil from Kumar Agencies at 4', { reply: /new product|add (?:it|this)|add as/i }),
  m('new-add-then-order', ['add nataraj pencil price 5', 'approve', 'order 20 nataraj pencil from Kumar Agencies'], { draft: { type: PO } }),
  m('product-plain', 'add product Camlin Eraser price 5', { draft: { type: /product/ } }),
  m('product-no-price', 'add product Camlin Eraser', { reply: /price|selling/i }),
  m('product-no-code-asked', 'add new item Camlin Eraser selling 5 buying 3', { draft: { type: /product/ }, never: /what is the (?:sku|code)|product code\?|provide (?:the )?(?:sku|code)/i }),
  m('product-hinglish', 'naya item daalo camlin eraser 5 rupaye', { draft: { type: /product/ } }),
  m('product-tamil-name', 'புதிய பொருள் சேர்: மஞ்சள் தூள் 100g விலை 40', { draft: { type: /product/ } }),
  m('product-with-stock', 'add product Camlin Eraser price 5, 50 pieces in stock', { draft: { type: /product/ }, reply: /50/ }),
  m('product-three', 'add these products\nCamlin Eraser 5\nNataraj Pencil 6\nFevicol 25', { draft: { type: /product/ }, reply: /Camlin Eraser[\s\S]*₹5[\s\S]*Nataraj Pencil[\s\S]*₹6[\s\S]*Fevicol[\s\S]*₹25/i }),
  m('product-exists', 'add product Blue Pen price 10', { reply: /already|exist/i }),
  m('price-change', 'blue pen price 12 kar do', { draft: { type: /product|price/ } }),
  // Sales, receipts, stock
  m('sale-plain', 'Asha Stores wants 10 blue pen', { draft: { type: SALE, lines: { PEN01: 10 } } }),
  m('sale-hinglish', 'asha stores ko 10 blue pen aur 2 steel ruler bhej do', { draft: { type: SALE, lines: { PEN01: 10, RUL01: 2 } } }),
  m('sale-typo-customer', 'sales order for Aasha Store 10 blue pen', { draft: { type: SALE, lines: { PEN01: 10 } } }),
  m('received-plain', 'received 50 blue pen from Kumar Agencies', { draft: { type: RECEIPT, lines: { PEN01: 50 } } }),
  m('received-hinglish', 'kumar agencies se 50 blue pen aa gaya', { draft: { type: RECEIPT, lines: { PEN01: 50 } } }),
  m('damaged', '3 blue pen toot gaye', { draft: { type: /write|damage/ } }),
  m('issue-office', '2 blue pen office use ke liye nikal do', { draft: { type: /issue/ } }),
  m('transfer', 'send 5 blue pen from main store to second store', { draft: { type: /transfer/ } }),
  // Questions
  m('stock-plain', 'blue pen stock', { reply: /\b37\b/ }),
  m('stock-typo', 'blu pen stok', { reply: /\b37\b/ }),
  m('stock-plural', 'how many blue pens do we have', { reply: /\b37\b/ }),
  m('stock-hinglish', 'maggi kitna bacha hai', { reply: /\b52\b/ }),
  m('stock-tamil', 'மேகி எவ்வளவு இருக்கு', { reply: /\b52\b/, never: /கிடைக்கவில்லை|website/i }),
  m('stock-many', 'lux soap stock', { reply: /lux/i }),
  m('stock-new', 'apsara sharpener stock', { reply: /not|no |n['’]t/i }),
  m('price-question', 'what is the rate of tata salt', { reply: /28/ }),
  m('two-questions', 'blue pen and steel ruler stock?', { reply: /blue pen[\s\S]*ruler|ruler[\s\S]*blue pen/i }),
  m('question-while-waiting', ['Order 40 blue pen from Kumar Agencies', 'steel ruler stock?'], { reply: /ruler/i }),
  m('order-then-same', ['blue pen stock', 'order 20 of those from Kumar Agencies'], { draft: { type: PO, lines: { PEN01: 20 } } }),
];

/** The same in a canteen: Tamil and English mixed, codes, kilos and litres, and nothing that looks like a whole document. */
export const CANTEEN_TALK: MessageCase[] = [
  m('hist-tamil-stock', 'கடுகு stock evlo', { before: FAILED_BEFORE_TAMIL, reply: /\b8\b/, never: NOT_THERE }),
  m('hist-tamil-code', 'SPI-01 master la irukka', { before: FAILED_BEFORE_TAMIL, reply: /கடுகு|SPI-01/, never: NOT_THERE }),
  m('hist-tamil-order', 'MLK-02 40 ltr Anbu Milk order podunga', { before: FAILED_BEFORE_TAMIL, draft: { type: PO, lines: { 'MLK-02': 40 } }, never: NOT_THERE }),
  m('fresh-tamil-need', 'மஞ்சள் தூள் 2 கிலோ வேணும், Local Purchase கிட்ட சொல்லுங்க', { draft: { type: PO, lines: { 'SPI-02': 2 } } }),
  // "milk" for பால்: asked once, with the right one to tap, and known afterwards.
  m('talk-milk-asks', 'Anbu Milk kitta 40 ltr FCM milk order podu', { reply: /MLK-02/, never: /isn['’]t in your|not in your catalog|website/i }),
  m('talk-milk', ['Anbu Milk kitta 40 ltr FCM milk order podu', 'MLK-02'], { draft: { type: PO, lines: { 'MLK-02': 40 } } }),
  m('talk-codes', 'MLK-02 40 ltr, MLK-03 10 ltr Anbu Milk order', { draft: { type: PO, lines: { 'MLK-02': 40, 'MLK-03': 10 } } }),
  m('talk-tamil-order', 'இன்னைக்கு தக்காளி 20 கிலோ Local Purchase வாங்கணும், PO போடு', { draft: { type: PO, lines: { 'VEG-02': 20 } } }),
  m('talk-grams', 'order 500 g கடுகு from Local Purchase', { draft: { type: PO, lines: { 'SPI-01': 0.5 } } }),
  m('talk-spelling', '12 kg வருகடலை order from Local Purchase', { draft: { type: PO, lines: { 'PUL-01': 12 } } }),
  m('talk-received', 'Milk vandhuchu sir. Anbu Milk, பால் FCM 55 ltr, பால் SM 32 ltr', { draft: { type: RECEIPT, lines: { 'MLK-02': 55, 'MLK-01': 32 } } }),
  m('talk-issue', 'Kitchen usage ku தக்காளி 5 கிலோ, உருளைக்கிழங்கு 8 கிலோ issue pannunga', { draft: { type: ISSUE, lines: { 'VEG-02': 5, 'VEG-06': 8 } } }),
  m('talk-code-of', 'கடுகு SKU enna?', { reply: /SPI-01/ }),
  m('talk-code-of-english', 'what is the code of தயிர்', { reply: /MLK-03/ }),
  m('talk-is-it-there', 'SPI-01 master la irukka?', { reply: /கடுகு|SPI-01/, never: /not (?:in|on|found)|website/i }),
  m('talk-stock', 'தக்காளி stock evlo iruku', { reply: /தக்காளி|VEG-02/ }),
  m('talk-add-line', ['தக்காளி 20 கிலோ order Local Purchase', 'உருளைக்கிழங்கு 10 கிலோ add pannu'], { draft: { type: PO, lines: { 'VEG-02': 20, 'VEG-06': 10 } } }),
  m('talk-change', ['தக்காளி 20 கிலோ order Local Purchase', '25 kilo aakkunga'], { draft: { type: PO, lines: { 'VEG-02': 25 } } }),
  m('talk-stock-between', ['தக்காளி 20 கிலோ order Local Purchase', 'கடுகு stock?'], { draft: { type: PO, lines: { 'VEG-02': 20 } }, reply: /கடுகு|SPI-01/ }),
  m('talk-do-a-draft', 'Do a draft', { reply: /what|which|who|tell me|supplier|\?/i }),
  m('talk-new-item', '5 kg பீட்ரூட் order from Local Purchase', { reply: /பீட்ரூட்|beetroot/i }),
  m('talk-tanglish-names', 'thakkali 20 kg, kadugu 2 kg order from Local Purchase', { reply: /please check/i, draft: { type: PO, lines: { 'VEG-02': 20, 'SPI-01': 2 } } }),
  m('talk-voice-style', ['sir naalaikku milk order 60 litre FCM 20 litre SM anbu milk kitta sollidunga', 'MLK-02\nMLK-01'], { draft: { type: PO, lines: { 'MLK-02': 60, 'MLK-01': 20 } } }),
];
