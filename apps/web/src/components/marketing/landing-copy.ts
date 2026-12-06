import { PLAN_CATALOG, TRIAL_DAYS } from '@/lib/plans';

/** Words for the landing page, in the order the page shows them. */

export const HERO = {
  titleLead: 'Stock, billing and GST.',
  /** The word under the hand-drawn underline. */
  titleAccentBefore: 'One ',
  titleAccentMark: 'simple',
  titleAccentAfter: ' app.',
  body: 'Manage stock across stores, buy from suppliers, bill with GST and track payments. One app for the whole shop.',
  reassurance: [`${TRIAL_DAYS}-day free trial`, 'No card needed', 'Cancel anytime'],
};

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
    points: ['Made from the invoice', 'Vehicle and transporter details', 'On the Pro and Plus plans'],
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

export type FeatureVisual = 'invoice' | 'stock';

export const FEATURES: { eyebrow: string; title: string; body: string; points: string[]; visual: FeatureVisual }[] = [
  {
    eyebrow: 'Sell',
    title: 'Bill in seconds, GST done for you',
    body: 'Sell at the counter or send a tax invoice. The GST is worked out and the stock moves on its own.',
    points: ['Point of sale and tax invoices', 'Service lines like fitting charges', 'Payments and dues tracked'],
    visual: 'invoice',
  },
  {
    eyebrow: 'Stock',
    title: 'Know what is on every shelf',
    body: 'One live stock list for all your stores and storage areas. Count, move and receive stock in a few taps.',
    points: ['Live stock across stores', 'Low stock alerts', 'Transfers between branches'],
    visual: 'stock',
  },
];

/** The rest of the box, one card each. */
export const MORE = [
  { title: 'Purchasing', body: 'Ask suppliers for quotes, compare them, raise purchase orders and book goods receipts against them.' },
  { title: 'Many stores and storage areas', body: 'Each store, warehouse and shelf keeps its own stock. Move stock between them and see it all together.' },
  { title: 'Barcodes and stock counts', body: 'Print barcode labels, scan at the counter and run stock counts that fix the numbers for you.' },
  { title: 'Reports and dues', body: 'Sales, stock and purchase reports for any day or store, with what customers owe and what you owe suppliers.' },
];

export const INTEGRATIONS = ['Razorpay', 'Shopify', 'WooCommerce', 'Google Sheets', 'Zoho Books', 'Google Drive'];

const pro = PLAN_CATALOG.pro;
const plus = PLAN_CATALOG.plus;

export const FAQ = [
  {
    q: 'How much does it cost?',
    a: `It is free for ${TRIAL_DAYS} days. After that, ${pro.name} is ₹${pro.monthlyDisplay} a month and ${plus.name} is ₹${plus.monthlyDisplay} a month. Paying yearly costs less. No setup fee.`,
  },
  {
    q: 'Do I need a card to start?',
    a: `No. Try it free for ${TRIAL_DAYS} days, then choose a plan only if you want to keep going.`,
  },
  {
    q: 'Can I manage more than one store?',
    a: 'Yes. Each store, warehouse and storage area keeps its own stock, and you see them all together.',
  },
  {
    q: 'Can I bring my products from Excel?',
    a: 'Yes. Import your product list with prices, HSN codes and GST rates from an Excel sheet, or add products one by one.',
  },
  {
    q: 'Will my team need training?',
    a: 'Most shops start billing on day one. Each person gets their own login and sees only what their role allows.',
  },
  {
    q: 'Is my data safe?',
    a: 'Your data is kept apart from every other business, access is by role, and paid plans include backups.',
  },
];

export const FINAL_CTA = {
  title: 'Run your whole shop from one place.',
  body: `Start free for ${TRIAL_DAYS} days. You can be billing in ten minutes.`,
};
