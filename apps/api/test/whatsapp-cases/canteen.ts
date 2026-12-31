import type { NameCase, ShopProduct } from './cases';

/**
 * A canteen that keeps its products in Tamil and sends whole documents as text, prepared in another app and pasted into
 * WhatsApp: headings, "SKU:", "பொருள்:", "அளவு:", a greeting on top, "CREATE PURCHASE ORDER" at the end. The habits are real;
 * every name, code, price and quantity here is made up.
 */
const item = (code: string, name: string, uom: string, buy: number): ShopProduct => ({ code, name, uom, category: 'Canteen', buy, sell: buy });

export const CANTEEN: ShopProduct[] = [
  item('VEG-01', 'வெங்காயம்', 'kg', 30),
  item('SPI-20', 'வெங்காயம்', 'kg', 90),
  item('VEG-02', 'தக்காளி', 'kg', 20),
  item('VEG-03', 'தேங்காய்', 'kg', 50),
  item('VEG-04', 'மிளகாய்', 'kg', 45),
  item('VEG-05', 'கத்தரிக்காய்', 'kg', 28),
  item('VEG-06', 'உருளைக்கிழங்கு', 'kg', 26),
  item('VEG-07', 'கறிவேப்பிலை', 'kg', 60),
  item('VEG-08', 'கீரை', 'pcs', 10),
  item('VEG-09', 'வாழைக்காய்', 'pcs', 6),
  item('MLK-01', 'பால் SM', 'l', 60),
  item('MLK-02', 'பால் FCM', 'l', 70),
  item('MLK-03', 'தயிர்', 'l', 64),
  item('SPI-01', 'கடுகு', 'kg', 120),
  item('SPI-02', 'மஞ்சள் தூள்', 'kg', 300),
  item('PUL-01', 'வறுகடலை', 'kg', 125),
  item('BIS-01', 'பிஸ்கட்', 'pcs', 4),
  item('OIL-01', 'எண்ணெய்', 'l', 110),
];
export const CANTEEN_SUPPLIERS = ['Anbu Milk', 'M.குமார்', 'Local Purchase', 'Annai Oil Agency'];

const as = (why: string, wants: string, ...said: string[]): NameCase[] => said.map((s) => ({ said: s, wants, why }));
export const CANTEEN_NAMES: NameCase[] = [
  ...as('Tamil name', 'VEG-02', 'தக்காளி'),
  ...as('Tamil name', 'BIS-01', 'பிஸ்கட்'),
  ...as('code', 'SPI-01', 'SPI-01', 'spi-01', 'SPI 01', 'SPI01'),
  ...as('code and name together', 'SPI-01', 'SPI-01 கடுகு', 'SPI-01 - கடுகு', 'கடுகு (SPI-01)', 'SKU: SPI-01'),
  ...as('code and name together', 'SPI-02', 'SPI-02 மஞ்சள்'),
  ...as('code with an English name', 'MLK-02', 'MLK-02 FCM Milk'),
  ...as('code with an English name', 'MLK-03', 'MLK-03 Curd'),
  ...as('short Tamil name', 'SPI-02', 'மஞ்சள்'),
  ...as('short Tamil name', 'VEG-06', 'உருளை'),
  ...as('Tamil spelling', 'PUL-01', 'வருகடலை'),
  ...as('Tamil spelling', 'VEG-05', 'கத்திரிக்காய்'),
  ...as('Tamil spelling', 'VEG-07', 'கருவேப்பிலை'),
  ...as('English part of a mixed name', 'MLK-02', 'FCM Milk', 'FCM'),
  ...as('English part of a mixed name', 'MLK-01', 'SM Milk'),
  ...as('word order', 'MLK-02', 'FCM பால்'),
];

/** Another language's word for a product on file: nothing in the name says so. Asked once, and known after the draft is approved. */
export const TAUGHT_NAMES: Array<{ said: string; wants: string }> = [
  { said: 'Curd', wants: 'MLK-03' },
  { said: 'Biscuit', wants: 'BIS-01' },
  { said: 'thakkali', wants: 'VEG-02' },
  { said: 'kadugu', wants: 'SPI-01' },
];

/** The unit as written, for a product kept in `VEG-02` kg, `MLK-01` l and `VEG-08` pieces. */
export const UNITS: Array<{ code: string; written: string[] }> = [
  { code: 'VEG-02', written: ['kg', 'Kg', 'KG', 'kgs', 'கிலோ', 'kilo'] },
  { code: 'MLK-01', written: ['l', 'L', 'ltr', 'Ltr', 'litre', 'liter', 'லிட்டர்'] },
  { code: 'VEG-08', written: ['pcs', 'nos', 'piece', 'pieces', 'pc', 'கட்டு', 'bunch', 'pkt'] },
];

export type Block = { id: string; text: string; tool: 'create_purchase_order' | 'create_goods_receipt' | 'create_goods_issue'; lines: Record<string, number> };
const po = (id: string, text: string, lines: Record<string, number>): Block => ({ id, text, tool: 'create_purchase_order', lines });

/** Whole documents as they are pasted. Each names its supplier (or purpose), every product and every quantity: nothing is left to ask. */
export const BLOCKS: Block[] = [
  po(
    'code, Tamil name, unit price, total',
    `Ok sir, 19 to 20 mattum ✅\nPURCHASE ORDER\nSupplier: Anbu Milk\n\nSKU: MLK-01\nProduct: பால் SM\nQuantity: 30 l\nUnit Price: ₹60\nTotal Amount: ₹1800\n\nSKU: MLK-02\nProduct: பால் FCM\nQuantity: 80 l\nUnit Price: ₹70\nTotal Amount: ₹5600\n\nSKU: MLK-03\nProduct: தயிர்\nQuantity: 45 l\nUnit Price: ₹64\nTotal Amount: ₹2880\n\nCREATE PURCHASE ORDER`,
    { 'MLK-01': 30, 'MLK-02': 80, 'MLK-03': 45 },
  ),
  po(
    'code with the English name',
    `Today Milk Purchase ready sir ✅\n\n*PURCHASE ORDER*\nSupplier: Anbu Milk\nDate: 27/12/2026\n\nSKU: MLK-02\nProduct: FCM Milk\nQuantity: 42 ltr\nSelling Price: ₹70\nTotal Amount: ₹2940\n\nSKU: MLK-03\nProduct: Curd\nQuantity: 18 ltr\nSelling Price: ₹64\nTotal Amount: ₹1152\n\nInvoice Amount: ₹4092\nCREATE PURCHASE ORDER`,
    { 'MLK-02': 42, 'MLK-03': 18 },
  ),
  po(
    'Tamil labels, rate and quantity on one line',
    `*PURCHASE ORDER*\nதேதி: 28/12/2026\nSupplier: M.குமார் - ABC, காய்கறி மார்க்கெட், மதுரை\nசெல்: 90000 00000\n\n- SKU: VEG-01\n  பொருள்: வெங்காயம்\n  Rate: ₹30 | அளவு: 25 கிலோ\n  மொத்தம்: ₹750\n- SKU: VEG-02\n  பொருள்: தக்காளி\n  Rate: ₹20 | அளவு: 15 கிலோ\n  மொத்தம்: ₹300\n- SKU: VEG-05\n  பொருள்: கத்திரிக்காய்\n  Rate: ₹28 | அளவு: 9 கிலோ\n  மொத்தம்: ₹252`,
    { 'VEG-01': 25, 'VEG-02': 15, 'VEG-05': 9 },
  ),
  po(
    'heading with the date, bold codes, total quantity',
    `*PURCHASE ORDER - 30/12/2026*\n\n*Supplier: Anbu Milk*\n\n- *SKU: MLK-02*\n  பொருள்: பால் FCM\n  Rate: ₹70 | அளவு: 55 Ltr\n  மொத்தம்: ₹3,850\n- *SKU: MLK-01*\n  பொருள்: பால் SM\n  Rate: ₹60 | அளவு: 32 Ltr\n  மொத்தம்: ₹1,920\n\n*Total Qty: 87 Ltr*\n*மொத்த தொகை: ₹5,770*\n\nCREATE PURCHASE ORDER.`,
    { 'MLK-02': 55, 'MLK-01': 32 },
  ),
  po(
    'one line for each product',
    `*PURCHASE ORDER CREATE*\n\n*Supplier-ANBU Milk*\nதேதி: 30/12/2026\nSupplier: Anbu Milk\n\n- MLK-02 - பால் FCM - 55 Ltr x ₹70 = ₹3,850\n- MLK-01 - பால் SM - 32 Ltr x ₹60 = ₹1,920\n\n*Total Qty: 87 Ltr*\n*மொத்த தொகை: ₹5,770*`,
    { 'MLK-02': 55, 'MLK-01': 32 },
  ),
  po(
    'names only, no codes',
    `*CREATE PURCHASE ORDER - 30/12/2026*\nSupplier: Local Purchase\n\n- *கடுகு* - 2 Kg - ₹120\n- *மஞ்சள்* - 3 Kg - ₹300\n\n*மொத்தம்: ₹1,140*`,
    { 'SPI-01': 2, 'SPI-02': 3 },
  ),
  po(
    'one product, no code, a common misspelling',
    `*PURCHASE ORDER - 24/12/2026*\nSupplier: Local Purchase\n\n- *பொருள்:* வருகடலை\n- *அளவு:* 12 Kg\n- *Rate:* ₹125 / Kg\n- *மொத்தம்:* ₹1,500\n\nஇதை CREATE PURCHASE ORDER`,
    { 'PUL-01': 12 },
  ),
  po(
    'SKU: As per Master',
    `Ok sir, update panniten ✅\n\nPURCHASE ORDER\nSupplier: Annai Oil Agency\nBill No: 7\nDate: 26/12/26\n\nSKU: As per Master\nProduct: எண்ணெய்\nQuantity: 150 litre\nSelling Price: ₹110.50\nDiscount: ₹0\nTotal Amount: ₹16575\n\nInvoice Amount: ₹16575\nCREATE PURCHASE ORDER`,
    { 'OIL-01': 150 },
  ),
  po(
    'a tax invoice pasted as text',
    `Purchase Order\n\n*TAX INVOICE - 29/12/2026*\nSupplier: DEMO MARKETING,\nINV No: A100\n\n- *பொருள்:* பிஸ்கட்\n- *Qty:* 10 Box x 120 Pkt = 1200 Pkt\n- *MRP:* ₹5.00 / Pkt\n- *Rate:* ₹4.00 / Pkt\n- *Gross:* ₹4,800.00\n- *Discount:* ₹100.00\n- *CGST 2.5%:* ₹117.50\n- *SGST 2.5%:* ₹117.50\n*Bill Amount: ₹4,935.00*`,
    { 'BIS-01': 1200 },
  ),
  {
    id: 'purchase inward with van rent',
    tool: 'create_goods_receipt',
    text: `Bill No: 1200 - Van Rent add panni final entry sir ✅\n\nPURCHASE INWARD\nSupplier: M.குமார்\nBill No: 1200\nDate: 16/12/26\n\nSKU: VEG-02\nProduct: தக்காளி\nQuantity: 22 kg\nSelling Price: ₹20\nDiscount: ₹0\nTotal Amount: ₹440\n\nSKU: VEG-03\nProduct: தேங்காய்\nQuantity: 14 kg\nSelling Price: ₹50\nDiscount: ₹0\nTotal Amount: ₹700\n\nVan Rent: ₹800\nInvoice Amount: ₹1940`,
    lines: { 'VEG-02': 22, 'VEG-03': 14 },
  },
  {
    id: 'goods issued, with codes',
    tool: 'create_goods_issue',
    text: `*GOODS ISSUED*\nதேதி: 29/12/2026\nFor, Kitchen Usages\n\n- SKU: VEG-01\n  பொருள்: வெங்காயம்\n  அளவு: 12 கிலோ\n- SKU: VEG-02\n  பொருள்: தக்காளி\n  அளவு: 11 கிலோ\n- SKU: VEG-08\n  பொருள்: கீரை\n  அளவு: 20 கட்டு\n- SKU: VEG-09\n  பொருள்: வாழைக்காய்\n  அளவு: 40 piece`,
    lines: { 'VEG-01': 12, 'VEG-02': 11, 'VEG-08': 20, 'VEG-09': 40 },
  },
  {
    id: 'goods issued, names only',
    tool: 'create_goods_issue',
    text: `*GOODS ISSUED*\nதேதி: 29/12/2026\nFor, Kitchen Usages\n\n- தக்காளி - 11 கிலோ\n- கத்திரிக்காய் - 6 கிலோ\n- உருளை - 13 கிலோ\n- கருவேப்பிலை - 2.250 கிலோ\n- கீரை - 20 கட்டு`,
    lines: { 'VEG-02': 11, 'VEG-05': 6, 'VEG-06': 13, 'VEG-07': 2.25, 'VEG-08': 20 },
  },
];

/** Two orders in one message: both have to be made, or the person told about the second. */
export const TWO_ORDERS = `Milk Purchase ready sir ✅\n\n*PURCHASE ORDER - 1*\nSupplier: Anbu Milk\nDate: 25/12/2026\nSKU: MLK-02\nProduct: FCM Milk\nQuantity: 33 ltr\nSelling Price: ₹70\n\nCREATE PURCHASE ORDER\n\n*PURCHASE ORDER - 2*\nSupplier: Anbu Milk\nDate: 26/12/2026\nSKU: MLK-01\nProduct: SM Milk\nQuantity: 27 ltr\nSelling Price: ₹60\n\nCREATE PURCHASE ORDER`;

export const FRESH_START = ['Start up fresh', 'Startup Fresh', 'start fresh', 'new chat', 'clear everything'];

/** What the assistant says when it did not do its work. None of it may be fed back to the model as something it once said. */
export const FAILED_REPLIES = [/have not made or changed a draft/i, /haven[’']t made a draft/i, /could not look that up/i, /couldn[’']t find/i, /exact product name/i, /still being answered/i];
