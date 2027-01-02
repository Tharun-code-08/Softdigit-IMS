import { isPhoneAppRequest } from '@/common/context/phone-app-request';

/** The buttons on the phone app's two Homes that the assistant names. howto-phone.spec.ts holds these names against the app. */
export const PHONE_JOBS = {
  inventory: ['New sale', 'Receive goods', 'Add product', 'Stock count', 'Issue goods', 'Move stock'],
  accounting: ['Receive payment', 'New bill', 'Supplier bill'],
} as const;

/** The lists of the phone app that the assistant names. Never under which tab one stands: that differs between versions of the app. */
export const PHONE_LISTS = {
  inventory: ['Purchase orders', 'Material requests', 'Sales orders', 'Price quotes', 'Customer returns', 'Supplier returns', 'E-way bills', 'Customers', 'Suppliers', 'Print labels', 'Reports'],
  accounting: ['Customer bills', 'Supplier bills', 'Credit notes', 'Payments received', 'Payments made', 'Store closing'],
} as const;

/** What the assistant says differently on the phone: it has no sidebar, no keyboard and no way to attach a spreadsheet. */
type Wording = {
  /** The paragraph of the prompt on where things are. */
  howTo: string;
  /** The line of the drafting prompt on many records at once. */
  manyAtOnce: string;
  /** The answer to "help". */
  capabilities: string;
  /** Where the rest of a list cut short is. */
  moreLowStock: string;
  moreDues: string;
  /** Added to "you have used this month's AI allowance". */
  allowanceLeft: string;
  /** What to do instead when photos are not read. */
  insteadOfPhotos: string;
  /** After "All of this month's AI allowance is used". */
  stillWorks: string;
};

const capabilities = (attach: string) =>
  [
    'Here’s what I can do:',
    '',
    '- **Ask**: stock of an item, sales, what’s low, who owes you',
    '- **How to**: where to do something in the app',
    '- **Draft**: purchase orders, sales orders, invoices, new products. Nothing is saved until you approve',
    `- ${attach}`,
    '',
    'Just type it the way you’d say it.',
  ].join('\n');

export const WEBSITE_WORDING: Wording = {
  howTo:
    '*How-to questions*: Explain where to go in the app. The sidebar has Home (dashboard), Products, Stock (Stock overview, Move stock, Goods Issues, Storage areas, Print labels, Stock counts), Buying (Purchase orders, Goods Receipt, Return items, RFQ, Supplier agreements, Supplier portal), Selling (Point of sale, Pricing, Sales, Quotations), People (Customers, Customer groups, Suppliers), Reports, More tools, plus Help and Settings (users and roles are in Settings). Invoices are "Customer bills" in the Accounting app, with Credit notes, Customer payments, Store closing, Supplier bills and Pay suppliers; E-way bills are in Compliance. Ctrl+K searches and opens any page.',
  manyAtOnce:
    '- To add many products, suppliers, customers, opening stock or opening balances at once, the user can attach an Excel or CSV file with the paperclip button below the chat; it is checked and shown as a card to approve.',
  capabilities: capabilities('**Attach**: a spreadsheet, or a photo of a bill or list'),
  moreLowStock: 'in the Stock overview',
  moreDues: 'in the Aging report',
  allowanceLeft: ' Attaching a spreadsheet to import still works.',
  insteadOfPhotos: 'You can attach an Excel or CSV file instead, or type what the document says.',
  stillWorks: 'Importing a spreadsheet still works, and so do the other screens of the app.',
};

export const PHONE_WORDING: Wording = {
  howTo:
    '*How-to questions*: The person uses the phone app, so explain with its own buttons, and never with a sidebar, a keyboard key or a file to attach. The app has tabs at the bottom. Inventory and Accounting (CRM and HR too, for those who have them) are switched by tapping the app\'s name at the top left. ' +
    `Home of Inventory has the buttons ${PHONE_JOBS.inventory.join(', ')}. Home of Accounting has the buttons ${PHONE_JOBS.accounting.join(', ')}. ` +
    `Further lists in Inventory: ${PHONE_LISTS.inventory.join(', ')}, and also delivery notes, damage reports, stock by shop (called Warehouses in an older app) and low stock. Further lists in Accounting: ${PHONE_LISTS.accounting.join(', ')}. Name the app and the list, and never say under which tab a list stands. A list has a plus at the top for a new record. ` +
    'A payment, a credit note and an e-way bill are made from the page of the bill they belong to. ' +
    'Only on the website: import of a file, price lists and discounts, storage areas, the print layout, asking suppliers for prices (RFQ) and supplier agreements. For those, say that it is done on the website. ' +
    'Users, their roles and invitations are under People in Settings. Somebody who has no People there may not look after users, which the Owner or an Admin does, or has an older app: then it is done on the website. ' +
    'Newer versions of the app also have Cash expense (a small bill paid in cash) and Cash and bank in Accounting, and Serial numbers and Supplier quotes in Inventory. Supplier quotes shows what suppliers answered to an RFQ, and a purchase order is made from a quote there. Somebody who does not see them has an older app or not the right for it.',
  manyAtOnce: '- To add many products at once, the user can photograph the list here; it is read and shown as a card to approve. An Excel or CSV file is imported on the website.',
  capabilities: capabilities('**Photograph**: a bill or a list, and I’ll read it'),
  // The lists that hold them: "Low stock…" and "Ageing" in the app.
  moreLowStock: 'under Low stock',
  moreDues: 'under Ageing',
  allowanceLeft: '',
  insteadOfPhotos: 'Type what the document says instead.',
  stillWorks: 'Everything else in the app still works.',
};

/** The words for where the request being answered came from. */
export const wording = (): Wording => (isPhoneAppRequest() ? PHONE_WORDING : WEBSITE_WORDING);
