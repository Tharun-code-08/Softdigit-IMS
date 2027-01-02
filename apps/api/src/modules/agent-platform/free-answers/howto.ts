import { normalizeQuestion } from './normalize';

/**
 * Ready answers to "how do I ...?" about the app. Page names follow the web app's menu (lib/apps/manifest.ts and
 * lib/simple-navigation.ts): keep them in step when a page is renamed. An answer is given only to someone who has the
 * page's permission; everyone else is left to the AI. Each has a second text for the phone app, which has other pages and
 * no Ctrl+K: howto-phone.spec.ts holds its names against the app. Older versions of the app get these answers too, so they
 * name the buttons of Home and the lists, and never the tab a list stands under.
 */
export type HowTo = {
  id: string;
  /** What the question is about, as "verb object" after the synonyms below. */
  keys: string[];
  permission?: string;
  en: string;
  hi: string;
  phone: PhoneAnswer;
};

type PhoneAnswer = {
  en: string;
  hi: string;
  /** The phone has no page for it: the answer sends to the website, and names its pages. */
  onWebsite?: true;
};

/** Words that make a message a how-to question. Without one of them it is a request, for the AI (it can draft). */
export const ASK = /\b(how|where|kaise|kese|kaisay|kahan|kaha|kidhar)\b/;
/** Hindi typed in English letters: the answer is given the same way. */
export const HINGLISH = /\b(kaise|kese|kaisay|kahan|kaha|kidhar|kare|karu|karen|karein|karna|banaye|banau|banayein|banate|dekhe|dekhu)\b/;

export const FILLER = new Set(
  'how where can could do does i we you to a an the my our new in on of for from this that app software please pls plz kindly bhai sir is are be should would go find me one also kaise kese kaisay kahan kaha kidhar kare karu karen karein karna karte hai hain h mai main me mein se ka ki ke ko ek naya nayi naye apna apne hum'.split(
    ' ',
  ),
);

/** Longer phrases first: they are replaced before single words. */
const PHRASES: Array<[RegExp, string]> = [
  [/\b(purchase orders?|p o|pos order)\b/g, 'po'],
  [/\b(sales orders?|customer orders?)\b/g, 'salesorder'],
  [/\b(goods receipts?|grn)\b/g, 'goodsreceipt'],
  [/\b(e way bills?|eway bills?|ewaybills?)\b/g, 'ewaybill'],
  [/\b(supplier bills?|purchase bills?|purchase invoices?)\b/g, 'supplierbill'],
  [/\b(stock counts?|stocktakes?|stock takes?|physical count)\b/g, 'stockcount'],
  [/\b(stock transfers?)\b/g, 'transfer stock'],
  [/\b(price quotes?|quotations?|quotes?)\b/g, 'quote'],
  [/\b(barcodes?|barcode labels?)( labels?)?\b/g, 'label'],
  [/\b(credit notes?)\b/g, 'creditnote'],
  [/\b(point of sale|pos billing|counter sale)\b/g, 'counter'],
  [/\b(goods issues?)\b/g, 'goodsissue'],
  [/\b(customer payments?|payment received|payment from customers?)\b/g, 'receipt money'],
  [/\b(supplier payments?|payment to suppliers?)\b/g, 'pay supplier'],
];

export const WORDS: Record<string, string> = {
  make: 'create', add: 'create', raise: 'create', generate: 'create', banaye: 'create', banau: 'create', banayein: 'create', banate: 'create', banana: 'create', jode: 'create', enter: 'create',
  record: 'create',
  items: 'product', item: 'product', products: 'product', suppliers: 'supplier', vendor: 'supplier', vendors: 'supplier', customers: 'customer',
  invoices: 'invoice', bill: 'invoice', bills: 'invoice', labels: 'label', users: 'user', staff: 'user', reports: 'report',
  receiving: 'receive', returns: 'return', moving: 'transfer', move: 'transfer', send: 'transfer', bhejen: 'transfer', bheje: 'transfer',
  printing: 'print', upload: 'import', dekhe: 'see', dekhu: 'see', view: 'see', check: 'see',
};

export const HOW_TOS: HowTo[] = [
  {
    id: 'create-po', keys: ['create po'], permission: 'purchase_order:read',
    en: 'Open **Buying → Purchase orders** and choose **New purchase order**. Pick the supplier, add the items and quantities, then save.', hi: '**Buying → Purchase orders** kholein aur **New purchase order** chunein. Supplier chunein, items aur quantity daalein, phir save karein.',
    phone: { en: 'In **Inventory**, open **Purchase orders** and tap the plus at the top. Pick the supplier, add the items and quantities, then save.', hi: '**Inventory** mein **Purchase orders** kholein aur upar plus dabayein. Supplier chunein, items aur quantity daalein, phir save karein.' },
  },
  {
    id: 'receive-stock', keys: ['receive stock', 'receive goods', 'receive stock supplier', 'receive goods supplier', 'create goodsreceipt', 'receive po', 'stock receive'],
    en: 'Open **Buying → Goods Receipt** and start a new one. Pick the purchase order (or the supplier), check the quantities that arrived, then post it to add the stock.', hi: '**Buying → Goods Receipt** kholein aur nayi receipt banayein. Purchase order (ya supplier) chunein, aayi hui quantity check karein, phir post karein. Stock jud jayega.',
    phone: { en: 'In **Inventory**, tap **Receive goods** on **Home**. Pick the order or the supplier, check what arrived, then save and post it to add the stock.', hi: '**Inventory** ke **Home** par **Receive goods** dabayein. Order ya supplier chunein, aaya hua maal check karein, phir save aur post karein. Stock jud jayega.' },
  },
  {
    id: 'create-invoice', keys: ['create invoice', 'create customer invoice', 'create invoice customer'],
    en: 'Open **Customer bills** (press Ctrl+K and type "Customer bills") and choose **New invoice**. To bill a walk-in customer, use **Selling → Point of sale**.', hi: '**Customer bills** kholein (Ctrl+K dabayein aur "Customer bills" likhein) aur **New invoice** chunein. Dukaan par turant bill ke liye **Selling → Point of sale** use karein.',
    phone: { en: 'In **Accounting**, tap **New bill** on **Home**. Pick the customer, add the items and save. To bill a walk-in customer at the counter, tap **New sale** on the **Home** of **Inventory**.', hi: '**Accounting** ke **Home** par **New bill** dabayein. Customer chunein, items daalein aur save karein. Dukaan par turant bill ke liye **Inventory** ke **Home** par **New sale** dabayein.' },
  },
  {
    id: 'counter-sale', keys: ['use counter', 'open counter', 'sell counter'],
    en: 'Open **Selling → Point of sale**. Scan or search the items, take the payment and print the bill.', hi: '**Selling → Point of sale** kholein. Items scan ya search karein, payment lein aur bill print karein.',
    phone: { en: 'In **Inventory**, tap **New sale** on **Home**. Scan or search the items, then take the payment.', hi: '**Inventory** ke **Home** par **New sale** dabayein. Items scan ya search karein, phir payment lein.' },
  },
  {
    id: 'create-product', keys: ['create product', 'create sku'], permission: 'product:read',
    en: 'Open **Products** and add a product: name, unit and selling price are the main fields. For many at once, use **Data import**.', hi: '**Products** kholein aur product jodein: naam, unit aur selling price zaroori hain. Ek saath bahut saare ho to **Data import** use karein.',
    phone: { en: 'In **Inventory**, tap **Add product** on **Home**: name, unit and selling price are the main fields. For many at once, send me a photo of the list here.', hi: '**Inventory** ke **Home** par **Add product** dabayein: naam, unit aur selling price zaroori hain. Ek saath bahut saare ho to list ki photo yahan bhejein.' },
  },
  {
    id: 'import-data', keys: ['import product', 'import data', 'import stock', 'import customer', 'import supplier', 'import excel', 'import excel file'], permission: 'data_import:read',
    en: 'Open **Data import**, choose what you are importing, and upload your Excel or CSV file. You can check every row before it is added. You can also attach the file here in the chat.', hi: '**Data import** kholein, kya import karna hai chunein aur Excel ya CSV file upload karein. Jodne se pehle har row check kar sakte hain. File yahan chat mein bhi attach kar sakte hain.',
    phone: { onWebsite: true, en: 'That is done on the website: open **Data import**, choose what you are importing, and upload your Excel or CSV file. You can check every row before it is added.', hi: 'Ye website par hota hai: **Data import** kholein, kya import karna hai chunein aur Excel ya CSV file upload karein. Jodne se pehle har row check kar sakte hain.' },
  },
  {
    id: 'create-supplier', keys: ['create supplier'], permission: 'supplier:read',
    en: 'Open **People → Suppliers** and choose **Add supplier**.', hi: '**People → Suppliers** kholein aur **Add supplier** chunein.',
    phone: { en: 'In **Inventory**, open **Suppliers** and tap the plus at the top.', hi: '**Inventory** mein **Suppliers** kholein aur upar plus dabayein.' },
  },
  {
    id: 'create-customer', keys: ['create customer'],
    en: 'Open **People → Customers** and choose **Add customer**.', hi: '**People → Customers** kholein aur **Add customer** chunein.',
    phone: { en: 'In **Inventory**, open **Customers** and tap the plus at the top.', hi: '**Inventory** mein **Customers** kholein aur upar plus dabayein.' },
  },
  {
    id: 'create-salesorder', keys: ['create salesorder'],
    en: 'Open **Selling → Sales** and choose **New sales order**. Pick the customer and add the items.', hi: '**Selling → Sales** kholein aur **New sales order** chunein. Customer chunein aur items daalein.',
    phone: { en: 'In **Inventory**, open **Sales orders** and tap the plus at the top. Pick the customer and add the items.', hi: '**Inventory** mein **Sales orders** kholein aur upar plus dabayein. Customer chunein aur items daalein.' },
  },
  {
    id: 'create-quote', keys: ['create quote', 'create quote customer', 'send quote', 'transfer quote'],
    en: 'Open **Selling → Quotations** and choose **New quotation**.', hi: '**Selling → Quotations** kholein aur **New quotation** chunein.',
    phone: { en: 'In **Inventory**, open **Price quotes** and tap the plus at the top.', hi: '**Inventory** mein **Price quotes** kholein aur upar plus dabayein.' },
  },
  {
    id: 'transfer-stock', keys: ['transfer stock', 'stock transfer'], permission: 'stock_transfer:read',
    en: 'Open **Stock → Move stock** and create a transfer: pick where it goes from and to, then the items and quantities.', hi: '**Stock → Move stock** kholein aur transfer banayein: kahan se kahan, phir items aur quantity chunein.',
    phone: { en: 'In **Inventory**, tap **Move stock** on **Home**: pick where it goes from and to, then the items and quantities.', hi: '**Inventory** ke **Home** par **Move stock** dabayein: kahan se kahan, phir items aur quantity chunein.' },
  },
  {
    id: 'count-stock', keys: ['create stockcount', 'do stockcount', 'start stockcount', 'stockcount', 'count stock', 'correct stock', 'adjust stock'],
    en: 'Open **Stock → Stock counts** and start a count. Enter what you actually have; the app shows the differences and corrects the stock when you post it.', hi: '**Stock → Stock counts** kholein aur count shuru karein. Jo stock asal mein hai wo daalein; app fark dikhayega aur post karne par stock theek karega.',
    phone: { en: 'In **Inventory**, tap **Stock count** on **Home** and start a count. Enter what you actually have; the app shows the differences, and the stock is corrected once the count is approved and posted.', hi: '**Inventory** ke **Home** par **Stock count** dabayein aur count shuru karein. Jo stock asal mein hai wo daalein; app fark dikhayega, aur count approve aur post hone par stock theek hoga.' },
  },
  {
    id: 'return-supplier', keys: ['return product', 'return goods', 'return stock', 'return product supplier', 'return goods supplier', 'create return'],
    en: 'To send items back to a supplier, open **Buying → Return items** and choose **New return**. For a customer return, open **Credit notes**.', hi: 'Supplier ko maal wapas bhejne ke liye **Buying → Return items** kholein aur **New return** chunein. Customer return ke liye **Credit notes** kholein.',
    phone: { en: 'To send goods back to a supplier, open **Supplier returns** in **Inventory** and tap the plus at the top. When a customer brings goods back, open **Customer returns**.', hi: 'Supplier ko maal wapas bhejne ke liye **Inventory** mein **Supplier returns** kholein aur upar plus dabayein. Customer maal wapas laye to **Customer returns** kholein.' },
  },
  {
    id: 'credit-note', keys: ['create creditnote'],
    en: 'Open **Credit notes** (press Ctrl+K and type it). Open the invoice first if the credit is against one.', hi: '**Credit notes** kholein (Ctrl+K dabakar likhein). Kisi invoice ke against ho to pehle wo invoice kholein.',
    phone: { en: 'In **Accounting**, open **Customer bills**, tap the bill and give the credit from its page.', hi: '**Accounting** mein **Customer bills** kholein, bill chunein aur usi page se credit dein.' },
  },
  {
    id: 'customer-payment', keys: ['create receipt money', 'receive money', 'receive payment', 'create payment', 'receive money customer', 'receive payment customer'],
    en: 'Open **Customer payments** (press Ctrl+K and type it) and record a customer payment against the invoice.', hi: '**Customer payments** kholein (Ctrl+K dabakar likhein) aur invoice ke against payment record karein.',
    phone: { en: 'In **Accounting**, tap **Receive payment** on **Home**, pick the bill and record what was paid.', hi: '**Accounting** ke **Home** par **Receive payment** dabayein, bill chunein aur jo mila wo record karein.' },
  },
  {
    id: 'pay-supplier', keys: ['pay supplier'],
    en: 'Open **Pay suppliers** (press Ctrl+K and type it) and record the payment against the supplier bill.', hi: '**Pay suppliers** kholein (Ctrl+K dabakar likhein) aur supplier bill ke against payment record karein.',
    phone: { en: 'In **Accounting**, open **Supplier bills**, tap the bill and record the payment from its page.', hi: '**Accounting** mein **Supplier bills** kholein, bill chunein aur usi page se payment record karein.' },
  },
  {
    id: 'supplier-bill', keys: ['create supplierbill'],
    en: 'Open **Supplier bills** (press Ctrl+K and type it) and add the bill the supplier gave you.', hi: '**Supplier bills** kholein (Ctrl+K dabakar likhein) aur supplier ka bill jodein.',
    phone: { en: 'In **Accounting**, tap **Supplier bill** on **Home** and add the bill the supplier gave you.', hi: '**Accounting** ke **Home** par **Supplier bill** dabayein aur supplier ka bill jodein.' },
  },
  {
    id: 'eway-bill', keys: ['create ewaybill'],
    en: 'Open **E-way bills** (under Compliance, or press Ctrl+K and type it) and choose **New e-way bill**.', hi: '**E-way bills** kholein (Compliance mein, ya Ctrl+K dabakar likhein) aur **New e-way bill** chunein.',
    phone: { en: 'Open the invoice or the delivery and make its e-way bill from that page. The ones you have are in **Inventory**, under **E-way bills**.', hi: 'Invoice ya delivery kholein aur usi page se e-way bill banayein. Bane hue bill **Inventory** mein **E-way bills** mein hain.' },
  },
  {
    id: 'print-label', keys: ['print label', 'create label'],
    en: 'Open **Stock → Print labels**, pick the items and how many labels, then print.', hi: '**Stock → Print labels** kholein, items aur labels ki ginti chunein, phir print karein.',
    phone: { en: 'In **Inventory**, open **Print labels**, add the items and how many labels, then share the labels as a PDF to print them.', hi: '**Inventory** mein **Print labels** kholein, items aur labels ki ginti chunein, phir print ke liye PDF share karein.' },
  },
  {
    id: 'goods-issue', keys: ['create goodsissue', 'issue goods', 'issue stock'], permission: 'goods_issue:read',
    en: 'Open **Stock → Goods Issues** to record stock leaving your store, with the reason.', hi: 'Store se bahar jaane wale stock ko **Stock → Goods Issues** mein reason ke saath record karein.',
    phone: { en: 'In **Inventory**, tap **Issue goods** on **Home** to record stock leaving your shop, with the reason.', hi: 'Dukaan se bahar jaane wale stock ke liye **Inventory** ke **Home** par **Issue goods** dabayein, aur reason likhein.' },
  },
  {
    id: 'reports', keys: ['see report', 'see sales report', 'see stock report', 'report', 'sales report', 'stock report'], permission: 'report:view',
    en: 'Open **Reports → All reports**. Sales, stock and buying can be seen for any period and store.', hi: '**Reports → All reports** kholein. Sales, stock aur buying kisi bhi period aur store ke liye dekh sakte hain.',
    phone: { en: 'In **Inventory**, open **Reports** for your stock, what to reorder and what makes money. For the sales of a day, a week or a month, ask me here. Newer versions of the app also have them under **Reports**, as Sales.', hi: '**Inventory** mein **Reports** kholein: stock, kya mangwana hai aur kisme munafa hai. Din, hafte ya mahine ki sales yahan mujhse puchhein. App ke naye version mein ye **Reports** mein Sales ke naam se bhi hai.' },
  },
  {
    id: 'create-user', keys: ['create user', 'invite user', 'create employee'], permission: 'settings:read',
    en: 'Open **Settings** and go to users and roles. Invite the person and choose what their role can do.', hi: '**Settings** kholein, users and roles mein jayein. Vyakti ko invite karein aur uska role chunein.',
    phone: { onWebsite: true, en: 'That is done on the website: open **Settings** and go to users and roles. Invite the person and choose what their role can do. If your app has People in Settings, you can do it there too.', hi: 'Ye website par hota hai: **Settings** kholein, users and roles mein jayein. Vyakti ko invite karein aur uska role chunein. Agar aapke app ki Settings mein People hai, to wahan bhi kar sakte hain.' },
  },
  {
    id: 'storage-area', keys: ['create storage area', 'create rack', 'create storage location'], permission: 'storage_location:read',
    en: 'Open **Stock → Storage areas** to add racks or areas inside a location.', hi: '**Stock → Storage areas** kholein aur location ke andar rack ya area jodein.',
    phone: { onWebsite: true, en: 'That is done on the website: open **Stock → Storage areas** to add racks or areas inside a location.', hi: 'Ye website par hota hai: **Stock → Storage areas** kholein aur location ke andar rack ya area jodein.' },
  },
  {
    id: 'company-logo', keys: ['change logo', 'change invoice design', 'change invoice format', 'change invoice template'], permission: 'settings:write',
    en: 'Open **Settings → Document templates** to set your print layout and branding.', hi: '**Settings → Document templates** kholein aur print layout aur logo set karein.',
    phone: { onWebsite: true, en: 'That is done on the website: open **Settings → Document templates** to set your print layout and branding.', hi: 'Ye website par hota hai: **Settings → Document templates** kholein aur print layout aur logo set karein.' },
  },
  {
    id: 'price-list', keys: ['create price list', 'change price list', 'create discount', 'create offer'], permission: 'product:read',
    en: 'Open **Selling → Pricing** for price lists, discounts and offers.', hi: '**Selling → Pricing** kholein: price list, discount aur offers yahin hain.',
    phone: { onWebsite: true, en: 'That is done on the website: open **Selling → Pricing** for price lists, discounts and offers.', hi: 'Ye website par hota hai: **Selling → Pricing** kholein. Price list, discount aur offers yahin hain.' },
  },
];

const BY_KEY = new Map<string, HowTo>(HOW_TOS.flatMap((h) => h.keys.map((key): [string, HowTo] => [key, h])));

/**
 * The ready answer for a how-to question, or null. The whole question, not a part of it, must be a known one once
 * filler words are dropped: "how do I create a PO" matches, "how do I create a PO for Ravi with 5 boxes" does not. `onPhone`:
 * in the words of the phone app.
 */
export function matchHowTo(text: string, permissions: readonly string[] | 'any', onPhone = false): { id: string; body: string } | null {
  let question = normalizeQuestion(text);
  if (question.length > 80 || !ASK.test(question)) return null;
  const hinglish = HINGLISH.test(question);
  for (const [pattern, word] of PHRASES) question = question.replace(pattern, word);
  const words = question
    .split(' ')
    .filter((w) => !FILLER.has(w))
    .map((w) => (Object.hasOwn(WORDS, w) ? WORDS[w]! : w));
  // Hindi puts the verb last ("po kaise banaye"): the English order is tried first, then the turned one.
  const turned = words.length > 1 ? [words[words.length - 1]!, ...words.slice(0, -1)] : words;
  const howTo = BY_KEY.get(words.join(' ')) ?? BY_KEY.get(turned.join(' '));
  if (!howTo || (howTo.permission && permissions !== 'any' && !permissions.includes(howTo.permission))) return null;
  const { en, hi } = onPhone ? howTo.phone : howTo;
  return { id: howTo.id, body: hinglish ? hi : en };
}
