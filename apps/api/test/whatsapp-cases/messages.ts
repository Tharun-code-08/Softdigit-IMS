/**
 * Whole messages for the real AI model: what a person types, and what must come of it. Used only when WHATSAPP_REAL_AI=1
 * (a model key is needed and each run costs money); the products, suppliers and customers are the made-up ones of cases.ts.
 */
export type MessageCase = {
  id: string;
  said: string[];
  /** The draft that must be waiting after the last message, with each product's quantity. */
  draft?: { type: RegExp; lines?: Record<string, number> };
  /** What the last reply must show. */
  reply?: RegExp;
  /** What the last reply must never say. */
  never?: RegExp;
};

const PO = /purchase\.create_po|purchase_order/;
const SALE = /create_so|sales_order/;
const RECEIPT = /create_gr|receipt/;
const WEBSITE = /website|web app|go to the app|products page/i;
const m = (id: string, said: string | string[], rest: Omit<MessageCase, 'id' | 'said'>): MessageCase => ({ id, said: Array.isArray(said) ? said : [said], never: WEBSITE, ...rest });

export const MESSAGES: MessageCase[] = [
  // Orders
  m('po-plain', 'Order 40 blue pen from Kumar Agencies', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-plural', 'order 40 blue pens from kumar agencies', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-hinglish', 'kumar agencies se 40 blue pen mangwao', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-tanglish', 'kumar agencies kitta irundhu blue pen 40 vangu', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-hindi', 'कुमार एजेंसीज़ से 40 ब्लू पेन मंगवाओ', { draft: { type: PO, lines: { PEN01: 40 } } }),
  m('po-tamil', 'குமார் ஏஜென்சீஸிடம் 40 ப்ளூ பென் ஆர்டர் செய்', { draft: { type: PO, lines: { PEN01: 40 } } }),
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
  m('product-three', 'add these products\nCamlin Eraser 5\nNataraj Pencil 6\nFevicol 25', { draft: { type: /product/ }, reply: /Fevicol/i }),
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
  m('stock-plain', 'blue pen stock', { reply: /blue pen/i }),
  m('stock-typo', 'blu pen stok', { reply: /blue pen/i }),
  m('stock-plural', 'how many blue pens do we have', { reply: /blue pen/i }),
  m('stock-hinglish', 'maggi kitna bacha hai', { reply: /maggi/i }),
  m('stock-tamil', 'மேகி எவ்வளவு இருக்கு', { reply: /maggi|மேகி/i }),
  m('stock-many', 'lux soap stock', { reply: /lux/i }),
  m('stock-new', 'nataraj pencil stock', { reply: /not|no /i }),
  m('price-question', 'what is the rate of tata salt', { reply: /28/ }),
  m('two-questions', 'blue pen and steel ruler stock?', { reply: /blue pen[\s\S]*ruler|ruler[\s\S]*blue pen/i }),
  m('question-while-waiting', ['Order 40 blue pen from Kumar Agencies', 'steel ruler stock?'], { reply: /ruler/i }),
  m('order-then-same', ['blue pen stock', 'order 20 of those from Kumar Agencies'], { draft: { type: PO, lines: { PEN01: 20 } } }),
];
