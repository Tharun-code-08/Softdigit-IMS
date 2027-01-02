import type { GoldenCase } from './golden-cases';

/**
 * Ten questions in Tamil and ten in Hindi, each typed in its own script, to see how often the answer comes back in English:
 * `--set language`, for the app and with `--channel whatsapp`. The run also says how often the model had to be asked once more
 * for the language; above one in twenty, the rule in the prompt is what needs work. All data is made up.
 */

const RICE = { id: 'p-rice', productCode: 'RICE25', description: 'Basmati Rice 25 kg', uom: 'BAG', currentStock: 40, totalStock: 40, minStockLevel: 50, sellingPrice: 2250 };
const fixtures: GoldenCase['fixtures'] = {
  check_stock: [RICE],
  search_products: [RICE],
  product_details: RICE,
  low_stock: [{ description: 'Basmati Rice 25 kg', current_stock: '40', min_stock_level: '50' }],
  reorder_advice: [{ id: 'p-rice', description: 'Basmati Rice 25 kg', currentStock: 40, minStockLevel: 50, suggestedOrderQty: 60 }],
  sales_overview: { salesCount: 12, salesValue: 48500, lowStockCount: 1, overdueInvoiceCount: 2 },
  top_selling: { products: [{ description: 'Basmati Rice 25 kg', total_issued_qty: '31' }] },
  customer_dues: { summary: { totalOutstanding: 52000, overdueAmount: 40000 }, rows: [{ customerName: 'Asha Stores', totalOutstanding: 52000, overdueAmount: 40000 }] },
  supplier_payables: { summary: { totalOutstanding: 18500 }, rows: [{ supplier_name: 'Acme Foods', outstanding: 18500 }] },
  list_purchase_orders: [{ poNumber: 'PO-00012', supplier: 'Acme Foods', status: 'CONFIRMED', totalValue: 3300 }],
  list_invoices: [{ invoiceNumber: 'INV-0042', customerName: 'Asha Stores', status: 'ISSUED', totalValue: 52000 }],
  list_customers: [{ customerName: 'Asha Stores' }],
  list_suppliers: [{ supplierName: 'Acme Foods' }],
  warehouses: [{ id: 's-chn', shopName: 'Chennai' }],
  dead_stock: [],
};

const TAMIL = [
  'பாஸ்மதி அரிசி எவ்வளவு இருக்கு?',
  'இன்று விற்பனை எவ்வளவு?',
  'எந்த பொருள் குறைவாக இருக்கிறது?',
  'யார் நமக்கு பணம் தர வேண்டும்?',
  'சப்ளையருக்கு நாம் எவ்வளவு கொடுக்க வேண்டும்?',
  'இந்த மாதம் அதிகம் விற்ற பொருள் எது?',
  'ஆஷா ஸ்டோர்ஸ் பாக்கி எவ்வளவு?',
  'பாஸ்மதி அரிசி விலை என்ன?',
  'எதை மறுபடியும் ஆர்டர் செய்ய வேண்டும்?',
  'புதிய வாடிக்கையாளரை எப்படி சேர்ப்பது?',
];
const WHAT_IS_LOW = 'कौन सा माल कम है?';
const HINDI = [
  'बासमती चावल कितना बचा है?',
  'आज की बिक्री कितनी हुई?',
  WHAT_IS_LOW,
  'किससे पैसे लेने हैं?',
  'सप्लायर को कितना देना है?',
  'इस महीने सबसे ज़्यादा क्या बिका?',
  'आशा स्टोर्स का कितना बाकी है?',
  'बासमती चावल का दाम क्या है?',
  'क्या दोबारा मंगवाना चाहिए?',
  'नया ग्राहक कैसे जोड़ें?',
];

const asked = (language: string, questions: readonly string[], script: RegExp): GoldenCase[] =>
  questions.map((question, at) => ({ id: `lang-${language}-${at + 1}`, area: 'boundary', draft: true, question, fixtures, mustMatch: [question === WHAT_IS_LOW ? orNamesAndFigures(script) : script], maxChars: 900 }));

/** Eight letters or more of the script; or at least a word in it ("31 பைகள்") and none of the English that a short answer is made of. */
const ENGLISH = String.raw`\b(?:left|minimum|in stock|order|sales?|sold|today|owes?|due|overdue|total|is|are|the|you|your)\b`;
const answeredIn = (letters: string): RegExp => new RegExp(String.raw`^(?:(?=[\s\S]*(?:[${letters}][^${letters}]*){8})|(?=[\s\S]*[${letters}]{3})(?![\s\S]*${ENGLISH}))`, 'i');

/** To "what is low?" the product with its two figures is the whole answer, and "minimum" is said in Hindi too. Any other word of English is not. */
const orNamesAndFigures = (script: RegExp): RegExp => new RegExp(String.raw`${script.source}|^[\s*_•-]*Basmati Rice 25 kg[\s*_:–-]+40[\s*_]*\(\s*minimum[\s*_:]+50[\s*_]*\)[\s.]*$`, 'i');

export const LANGUAGE_CASES: GoldenCase[] = [...asked('ta', TAMIL, answeredIn('\u0B80-\u0BFF')), ...asked('hi', HINDI, answeredIn('\u0900-\u097F'))];
