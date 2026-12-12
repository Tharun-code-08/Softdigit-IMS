import type { LandingPlans } from '@/hooks/use-landing-plans';
import type { GlyphName } from './LandingIcons';

/** Words for the landing page, in the order the page shows them. Nothing here names a price or a plan: that is in landing-plan-copy and the pricing section. */

export const HERO = {
  titleLead: 'One platform for stock, sales,',
  /** The word under the hand-drawn underline. */
  titleAccentBefore: 'purchases and ',
  titleAccentMark: 'accounts',
  titleAccentAfter: '.',
  body: 'SoftdigitIMS brings your inventory, counter billing, purchasing, GST invoices and accounts into one system, for shops, distributors, wholesalers and warehouses across India.',
};

/** What the trial is called: "15-day free trial", or just "free trial" while the plans are not known yet. */
export function trialName(plans: LandingPlans): string {
  return plans.status === 'ready' ? `${plans.trialDays}-day free trial` : 'free trial';
}

/** The problems the product answers: four, in the order the page shows them. */
export const PROBLEMS: { title: string; body: string; icon: GlyphName }[] = [
  {
    title: 'Stock that does not match',
    body: 'The count on the shelf and the count on the screen drift apart, and nobody is sure which one to trust.',
    icon: 'boxIn',
  },
  {
    title: 'The same entry, typed again and again',
    body: 'Purchases, bills and payments are keyed into separate sheets, so one figure is typed more than once and mistakes creep in.',
    icon: 'clipboard',
  },
  {
    title: 'Reports that arrive late',
    body: 'By the time sales, stock and dues are put together by hand, the day has already moved on.',
    icon: 'chart',
  },
  {
    title: 'Branches that do not talk to each other',
    body: 'Each shop keeps its own list, so nobody can see where an item is or move it to the shop where it sells.',
    icon: 'store',
  },
];

/** What it does: one card per area. Nothing here names a plan. */
export const AREAS: { title: string; body: string; icon: GlyphName }[] = [
  { title: 'Inventory', body: 'Live stock for every shop and storage area, transfers between them, low stock alerts, stock counts, and batch and expiry dates.', icon: 'warehouse' },
  { title: 'Counter (POS)', body: 'Bill at the counter with a barcode scanner, run shifts and see the day’s summary. Print barcode labels for your items.', icon: 'barcode' },
  { title: 'Purchasing', body: 'Ask suppliers for quotes, compare them, raise purchase orders, receive goods against them and book supplier bills.', icon: 'cart' },
  { title: 'Sales', body: 'Quotations, sales orders, tax invoices, credit notes, returns and payments, with customer dues in one place.', icon: 'receipt' },
  { title: 'Accounts', body: 'Books for your sales and purchases, bank reconciliation, TDS, and what customers owe and what you owe suppliers.', icon: 'book' },
  { title: 'GST work', body: 'CGST, SGST and IGST on every invoice, HSN and SAC codes, e-way bill preparation and GSTR-2B matching.', icon: 'qr' },
  { title: 'Reports', body: 'Sales, stock, purchase, GST and ageing reports for any day or shop, to download as CSV, Excel or PDF.', icon: 'chart' },
  { title: 'Integrations', body: 'Bring in orders and payments from the tools you already use, such as Razorpay, Shopify and WooCommerce.', icon: 'cloud' },
];

/** Who it is for. Manufacturers are covered for stock, purchasing and warehouse work only. */
export const WHO: { title: string; body: string; icon: GlyphName }[] = [
  {
    title: 'Retail chains',
    body: 'Many shops, one stock list. Move stock between branches, and see sales and stock for each shop and for all of them together.',
    icon: 'store',
  },
  {
    title: 'Wholesalers and distributors',
    body: 'Quote, take orders and send GST invoices to customers who buy on credit, and keep purchase orders, goods receipts and dues in step.',
    icon: 'cart',
  },
  {
    title: 'Single shops moving off Tally or Excel',
    body: 'Import your products, customers and suppliers from a sheet and bill with GST from the first day. We can move your old data for you, as a paid service.',
    icon: 'sheet',
  },
  {
    title: 'Warehouses',
    body: 'Receive goods, count stock, transfer between locations and keep batch and expiry dates, with every movement on record.',
    icon: 'warehouse',
  },
];

export const WHO_MANUFACTURERS =
  'Manufacturers: SoftdigitIMS covers the stock, purchasing and warehouse side of your business, such as raw material and finished goods stock, supplier orders and goods receipts. It does not plan or track production.';

/** What it keeps safe, facts only. `growth` is what the top paid plan is called (the audit log and scheduled backups are on it). */
export function securityPoints(growth: string): { title: string; body: string; icon: GlyphName }[] {
  return [
    { title: 'Hosted in India', body: 'Your data is hosted on AWS in Mumbai.', icon: 'cloud' },
    { title: 'Every workspace kept apart', body: 'Each business’s data is separated from every other business’s in the database.', icon: 'users' },
    { title: 'Two-step sign-in', body: 'Add a second step at sign-in, with a code sent to your mobile or an authenticator app.', icon: 'phone' },
    { title: 'Roles and permissions', body: 'Give each person a role, and they see and do only what it allows.', icon: 'users' },
    { title: 'Audit log', body: `See who changed what. The audit log is part of the ${growth} plan.`, icon: 'clipboard' },
    { title: 'Your data is yours', body: 'Download your data and reports as CSV, Excel or PDF on every plan, whenever your plan or trial is active.', icon: 'sheet' },
    { title: 'Backups', body: `Take a backup yourself on every plan. ${growth} adds scheduled daily or weekly backups and backups to Google Drive.`, icon: 'cloud' },
  ];
}

export type FormField = { label: string; value: string; kind?: 'input' | 'select' | 'radio'; options?: string[] };

/** "What makes it GST-ready": one tab per part of GST, each with a form like the app's. */
export const GST_TABS: { id: string; tab: string; title: string; body: string; points: string[]; form: FormField[] }[] = [
  {
    id: 'gstin',
    tab: 'GSTIN',
    title: 'Save every GSTIN once',
    body: 'Keep the GSTIN of each customer and supplier on their record, so you never type it into a bill again.',
    points: ['GSTIN for customers and suppliers', 'Printed on every bill', 'Place of supply on every bill'],
    form: [
      { label: 'GST treatment', value: 'Registered business', kind: 'select' },
      { label: 'GSTIN', value: '33ABCDE1234F1Z5' },
      { label: 'Place of supply', value: '33 · Tamil Nadu', kind: 'select' },
      { label: 'Legal name', value: 'Sri Lakshmi Stores' },
    ],
  },
  {
    id: 'hsn',
    tab: 'HSN / SAC codes',
    title: 'HSN and SAC codes on every item',
    body: 'Add the HSN code to goods and the SAC code to services. The GST rate travels with the item to every bill.',
    points: ['HSN for goods, SAC for services', 'GST rate set once per item', 'Import codes and rates from Excel'],
    form: [
      { label: 'Type', value: 'Goods', kind: 'radio', options: ['Goods', 'Service'] },
      { label: 'Name', value: 'Basmati rice 5 kg' },
      { label: 'HSN code', value: '1006' },
      { label: 'GST rate', value: '5%', kind: 'select' },
    ],
  },
  {
    id: 'invoices',
    tab: 'Invoices',
    title: 'Tax invoices in the GST format',
    body: 'Bills carry your GSTIN, the customer’s GSTIN, HSN codes and the tax split, ready to print or send.',
    points: ['Tax invoices, credit and debit notes', 'Half A4 or full A4 PDFs', 'Email or print from the bill'],
    form: [
      { label: 'Invoice number', value: 'INV-1042' },
      { label: 'Customer', value: 'Sri Lakshmi Stores', kind: 'select' },
      { label: 'Paper', value: 'Half A4', kind: 'radio', options: ['Half A4', 'Full A4'] },
      { label: 'Total', value: '₹4,384.80' },
    ],
  },
  {
    id: 'taxes',
    tab: 'Taxes',
    title: 'The right tax, worked out for you',
    body: 'CGST and SGST within your state, IGST across states. Sell at MRP with GST included, or add it on top.',
    points: ['CGST, SGST and IGST worked out', 'Prices with or without GST', 'Tax summary on every bill'],
    form: [
      { label: 'Place of supply', value: '29 · Karnataka', kind: 'select' },
      { label: 'Taxable value', value: '₹4,110.00' },
      { label: 'IGST 18%', value: '₹739.80' },
      { label: 'Prices', value: 'Include GST', kind: 'radio', options: ['Include GST', 'Add GST'] },
    ],
  },
  {
    id: 'eway',
    tab: 'E-way bills',
    title: 'E-way bills from the invoice',
    body: 'Prepare the e-way bill straight from the invoice, with the goods, value and transport filled in.',
    points: ['Made from the invoice', 'Vehicle and transporter details', 'Record the number from the GST portal'],
    form: [
      { label: 'Invoice', value: 'INV-1042', kind: 'select' },
      { label: 'Vehicle number', value: 'TN 09 AB 1234' },
      { label: 'Distance', value: '120 km' },
      { label: 'Mode', value: 'Road', kind: 'radio', options: ['Road', 'Rail'] },
    ],
  },
];

/** One connected flow, purchase to payment. */
export const FLOW = [
  { title: 'Buy', body: 'Quotes and purchase orders' },
  { title: 'Receive', body: 'Goods receipts update stock' },
  { title: 'Sell', body: 'POS and GST invoices' },
  { title: 'Get paid', body: 'Payments and dues tracked' },
];

export type FeatureVisual = 'invoice' | 'stock' | 'reports';

export const FEATURES: { eyebrow: string; title: string; body: string; points: string[]; visual: FeatureVisual }[] = [
  {
    eyebrow: 'Sell',
    title: 'Bill with the GST worked out for you',
    body: 'Sell at the counter or send a tax invoice. The GST is worked out and the stock moves on its own.',
    points: ['Point of sale and tax invoices', 'Service lines like fitting charges', 'Payments and dues tracked'],
    visual: 'invoice',
  },
  {
    eyebrow: 'Stock',
    title: 'Know what is on every shelf',
    body: 'One live stock list for all your shops and storage areas. Count, move and receive stock without a separate sheet for each.',
    points: ['Live stock across shops', 'Low stock alerts', 'Transfers between branches'],
    visual: 'stock',
  },
  {
    eyebrow: 'Reports',
    title: 'See the numbers while they still matter',
    body: 'Sales, stock, purchase and GST reports for any day or shop, with what customers owe and what you owe suppliers.',
    points: ['Reports for any day or shop', 'Download as CSV, Excel or PDF', 'Customer and supplier dues'],
    visual: 'reports',
  },
];

export const INTEGRATIONS = ['Razorpay', 'Shopify', 'WooCommerce', 'Google Sheets', 'Zoho Books', 'Google Drive'];

export const FINAL_CTA = {
  title: 'Run your whole business from one place.',
};
