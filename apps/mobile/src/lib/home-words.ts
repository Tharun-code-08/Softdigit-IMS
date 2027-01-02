/**
 * What the two Homes say, in one place as lib/assistant-words has it for Ask AI. The names of the jobs stand in the page list (lib/apps/manifest), and those of
 * half-typed forms in lib/home/left-off.
 */

const count = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export const HOME_WORDS = {
  /** `hour`: by the clock of the company. */
  greeting: (hour: number) => (hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'),
  search: 'Search products, customers, orders…',
  searchAccounting: 'Search bills, customers, suppliers…',
  searchLabel: 'Search products, customers, suppliers and documents',
  scan: 'Scan a barcode',
};

/** While the company has no product yet. */
export const START_WORDS = {
  title: 'Get started',
  products: 'Add your products',
  productsAbout: 'Name, price and GST, with the stock you have now. Or import many at once on the website.',
  receive: 'Receive stock as it arrives',
  receiveAbout: 'Record what arrives from suppliers with a goods receipt.',
};

/** For whoever has a shift open at the till. */
export const TILL_WORDS = {
  till: 'Shop counter',
  openSince: (time: string, sales: number) => `Shift open since ${time} · ${count(sales, 'sale')}`,
  sell: 'New sale',
  sales: 'Today’s sales',
  close: 'Close shift',
};

export const WAITING_WORDS = {
  title: 'Waiting for you',
  nothing: 'Nothing is waiting for you.',
  hr: (waiting: number) => `${waiting} waiting in HR`,
  hrAbout: 'For an answer, such as about leave or a check-in',
  /** `what`: "2 documents". */
  notSent: (what: string) => `${what} not sent yet`,
  notSentAbout: 'Kept on this phone. See what waits, and why.',
};

export const LEFT_OFF_WORDS = {
  title: 'Where you left off',
  about: (time: string) => `Half typed at ${time}`,
};

export const TODAY_WORDS = {
  title: 'Today',
  ofShop: (shop: string) => `The figures are of ${shop}.`,
  failed: 'Could not load the figures of today and of your stock.',
  offline: 'The figures of today and of your stock need a connection.',
  loading: 'Loading today’s figures…',
  notLoaded: 'Could not load today’s figures.',
  needsSignal: 'Today’s figures need a connection.',
  sales: 'Sales',
  bills: (bills: number) => count(bills, 'bill'),
  returned: (amount: string) => `${amount} returned`,
  purchases: 'Purchases',
  orders: (orders: number) => count(orders, 'purchase order'),
};

export const STOCK_WORDS = {
  title: 'Stock',
  low: 'Low stock',
  lowInProducts: 'See which ones in Products',
  out: (out: number) => `${out} of them out of stock`,
  atLeastOut: (out: number) => `At least ${out} of them out of stock`,
  toReceive: 'Orders to receive',
  toReceiveAbout: 'Something is still to come',
  drafts: 'Draft receipts',
  draftsAbout: 'Not posted, so not in stock yet',
  /** Where nobody knows how many there are. */
  draftsLook: 'See whether one waits to be posted',
  openOrders: 'Open sales orders',
  openOrdersAbout: 'Something is still to ship',
  notRead: 'How many could not be read',
};

export const MONEY_WORDS = {
  title: 'Accounting',
  asOf: (day: string) => `As of ${day}`,
  failed: 'Could not load the accounting summary.',
  nothing: 'Nothing to show here for your role yet.',
  /** `shop`: the one that the lists show. */
  allShops: (shop: string) => `These amounts are of all your shops together. The lists show ${shop} only.`,
  receive: 'To receive',
  received: 'Collected this month',
  receiveOpens: 'customer bills',
  pay: 'To pay',
  paid: 'Paid this month',
  payOpens: 'supplier bills',
  open: (bills: number) => count(bills, 'open bill'),
  overdue: (bills: number) => `Overdue · ${count(bills, 'bill')}`,
  dueSoon: (bills: number) => `Due in 7 days · ${count(bills, 'bill')}`,
  cash: 'Cash and bank',
  cashOpens: 'the accounts',
  /** What a screen reader says of a card that opens something, one part after the other. */
  spoken: (parts: readonly string[], opens: string) => `${parts.join('. ')}. Open ${opens}`,
  stock: 'Stock value',
  stockAbout: 'What the goods in your shops cost you',
  month: 'This month',
  sales: 'Sales',
  expenses: 'Expenses',
  profit: 'Profit',
  loss: 'Loss',
  setUp: 'Set up your books on the website to see cash, bank and profit here.',
  lateCustomers: 'Most overdue customers',
  lateSuppliers: 'Most overdue suppliers',
};
