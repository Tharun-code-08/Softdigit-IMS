export const dashboardKeys = {
  all: ['dashboard'] as const,
  /** `shopId`: left out for the figures of every shop. */
  summary: (shopId?: string) => [...dashboardKeys.all, 'summary', shopId ?? 'all'] as const,
};

export const productKeys = {
  all: ['products'] as const,
  lists: () => [...productKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...productKeys.lists(), filters] as const,
  details: () => [...productKeys.all, 'detail'] as const,
  detail: (id: string) => [...productKeys.details(), id] as const,
};

export const barcodeKeys = {
  all: ['barcodes'] as const,
  list: (filters: Record<string, unknown>) => [...barcodeKeys.all, 'list', filters] as const,
  ofProduct: (productId: string) => [...barcodeKeys.all, 'product', productId] as const,
};

/** What a product is described with. */
export const catalogueKeys = {
  categories: ['product-categories'] as const,
  units: ['uoms'] as const,
};

export const giKeys = {
  all: ['goods-issues'] as const,
  lists: () => [...giKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...giKeys.lists(), filters] as const,
  details: () => [...giKeys.all, 'detail'] as const,
  detail: (id: string) => [...giKeys.details(), id] as const,
};

export const alertKeys = {
  all: ['alerts'] as const,
  /** `shopId`: '' for every shop, whose copy on the phone stays where earlier versions of the app have put it. */
  list: (shopId: string) => [...alertKeys.all, 'list', ...(shopId ? [shopId] : [])] as const,
};

export const notificationKeys = {
  all: ['notifications'] as const,
  list: (unreadOnly: boolean) => [...notificationKeys.all, 'list', { unreadOnly }] as const,
  unread: () => [...notificationKeys.all, 'unread'] as const,
  preferences: () => [...notificationKeys.all, 'preferences'] as const,
};

export const approvalKeys = {
  all: ['approvals'] as const,
  list: (box: string, decided: string) => [...approvalKeys.all, 'list', box, decided] as const,
  count: () => [...approvalKeys.all, 'count'] as const,
  detail: (id: string) => [...approvalKeys.all, 'detail', id] as const,
  comments: (id: string) => [...approvalKeys.all, 'comments', id] as const,
};

/** What the team says about a record, by its kind (lib/kit/record-kind). Never written to the phone, so not below the keys of its record. */
export const commentKeys = {
  all: ['record-comments'] as const,
  of: (kind: string, id: string) => [...commentKeys.all, kind, id] as const,
};

export const poKeys = {
  all: ['purchase-orders'] as const,
  lists: () => [...poKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...poKeys.lists(), filters] as const,
  details: () => [...poKeys.all, 'detail'] as const,
  detail: (id: string) => [...poKeys.details(), id] as const,
};

export const grKeys = {
  all: ['goods-receipts'] as const,
  lists: () => [...grKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...grKeys.lists(), filters] as const,
  details: () => [...grKeys.all, 'detail'] as const,
  detail: (id: string) => [...grKeys.details(), id] as const,
};

export const stockCountKeys = {
  all: ['stock-count'] as const,
  lists: () => [...stockCountKeys.all, 'list'] as const,
  /** `shop`: null where none is known yet. */
  list: (shop: string | null | undefined) => [...stockCountKeys.lists(), shop ?? null] as const,
  detail: (id: string) => [...stockCountKeys.all, 'detail', id] as const,
  approvers: (shop: string | null | undefined) => [...stockCountKeys.all, 'approvers', shop ?? null] as const,
  counters: (shop: string | null | undefined) => [...stockCountKeys.all, 'counters', shop ?? null] as const,
};

export const soKeys = {
  all: ['sales-orders'] as const,
  lists: () => [...soKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...soKeys.lists(), filters] as const,
  details: () => [...soKeys.all, 'detail'] as const,
  detail: (id: string) => [...soKeys.details(), id] as const,
};

export const invoiceKeys = {
  all: ['invoices'] as const,
  lists: () => [...invoiceKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...invoiceKeys.lists(), filters] as const,
  details: () => [...invoiceKeys.all, 'detail'] as const,
  detail: (id: string) => [...invoiceKeys.details(), id] as const,
  /** Not below `all`: a new bill does not change them. */
  paymentTerms: () => ['invoice-payment-terms'] as const,
};

export const quoteKeys = {
  all: ['sales-quotations'] as const,
  lists: () => [...quoteKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...quoteKeys.lists(), filters] as const,
  detail: (id: string) => [...quoteKeys.all, 'detail', id] as const,
};

/** Money received from customers and paid to suppliers, by side. */
export const paymentKeys = {
  all: ['payments'] as const,
  lists: () => [...paymentKeys.all, 'list'] as const,
  list: (side: string, filters: Record<string, unknown>) => [...paymentKeys.lists(), side, filters] as const,
  detail: (side: string, id: string) => [...paymentKeys.all, 'detail', side, id] as const,
};

/** The till: its shifts and its bills. */
export const posKeys = {
  all: ['pos'] as const,
  tills: (shopId: string) => [...posKeys.all, 'tills', shopId] as const,
  shifts: (shopId: string, status?: string) => [...posKeys.all, 'shifts', shopId, status ?? 'all'] as const,
  shift: (id: string) => [...posKeys.all, 'shift', id] as const,
  sales: (filters: Record<string, unknown>) => [...posKeys.all, 'sales', filters] as const,
};

/** The store days of a shop. */
export const closingKeys = {
  all: ['store-closings'] as const,
  list: (shopId: string) => [...closingKeys.all, shopId] as const,
  summary: (shopId: string, date: string) => [...closingKeys.all, 'summary', shopId, date] as const,
};

/** What suppliers are asked for prices of, and what they have answered. */
export const quoteRequestKeys = {
  all: ['quote-requests'] as const,
  list: () => [...quoteRequestKeys.all, 'list'] as const,
  detail: (id: string) => [...quoteRequestKeys.all, 'detail', id] as const,
  quotes: (id: string) => [...quoteRequestKeys.all, 'quotes', id] as const,
  products: (ids: readonly string[]) => ['quoted-products', ...ids] as const,
};

export const supplierKeys = {
  all: ['suppliers'] as const,
  lists: () => [...supplierKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...supplierKeys.lists(), filters] as const,
  details: () => [...supplierKeys.all, 'detail'] as const,
  detail: (id: string) => [...supplierKeys.details(), id] as const,
};

export const customerKeys = {
  all: ['customers'] as const,
  lists: () => [...customerKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...customerKeys.lists(), filters] as const,
  details: () => [...customerKeys.all, 'detail'] as const,
  detail: (id: string) => [...customerKeys.details(), id] as const,
};

/** The people of the company, who was invited, and the roles. It stays in the memory of the app as long as a list does. */
export const peopleKeys = {
  all: ['people'] as const,
  list: () => [...peopleKeys.all, 'list'] as const,
  invitations: () => [...peopleKeys.all, 'invitations'] as const,
  roles: () => [...peopleKeys.all, 'roles'] as const,
  person: (id: string) => [...peopleKeys.all, 'person', id] as const,
  shops: (id: string) => [...peopleKeys.all, 'shops', id] as const,
};

export const reportKeys = {
  all: ['reports'] as const,
  inventory: (filters?: Record<string, unknown>) => [...reportKeys.all, 'inventory', filters] as const,
  lowStock: (filters?: Record<string, unknown>) => [...reportKeys.all, 'low-stock', filters] as const,
  lowStockOf: (productId: string) => [...reportKeys.all, 'low-stock-of', productId] as const,
  fastMoving: (filters?: Record<string, unknown>) => [...reportKeys.all, 'fast-moving', filters] as const,
  deadStock: (filters?: Record<string, unknown>) => [...reportKeys.all, 'dead-stock', filters] as const,
  reorder: (filters?: Record<string, unknown>) => [...reportKeys.all, 'reorder', filters] as const,
  profitability: (filters?: Record<string, unknown>) => [...reportKeys.all, 'profitability', filters] as const,
  sales: (filters: Record<string, unknown>) => [...reportKeys.all, 'sales', filters] as const,
  shopSales: (filters: Record<string, unknown>) => [...reportKeys.all, 'shop-sales', filters] as const,
  ageing: (filters: Record<string, unknown>) => [...reportKeys.all, 'ageing', filters] as const,
  shopSummary: (filters?: Record<string, unknown>) => [...reportKeys.all, 'shop-summary', filters] as const,
  overview: (filters?: Record<string, unknown>) => [...reportKeys.all, 'overview', filters] as const,
};

/**
 * What is worked out from bills, payments, credit, the cash of a day and the cost of what was sold: the money of the Accounting home and of one
 * customer or supplier, statements, the ageing, and the reports from the books. Whoever changes one of those has all of these read again.
 */
export const MONEY_FIGURES = [['finance-overview'], ['party-finance'], ['statement'], ['aging'], ['profit-and-loss'], ['balance-sheet'], ['cash-book']] as const;

/** What the search over everything has found. */
export const searchKeys = {
  all: ['search'] as const,
  of: (kind: string, asked: { search: string; shopId: string }) => [...searchKeys.all, kind, asked] as const,
};

/** What waits on this phone until the server has it (lib/waiting-work). It is read from the phone, again after each change, and never from the server. */
export const waitingKeys = {
  all: ['not-sent'] as const,
  work: (userId: string | undefined, companyId: string | null | undefined) => [...waitingKeys.all, 'work', userId, companyId] as const,
  documents: (userId: string | undefined, companyId: string | null | undefined) => [...waitingKeys.all, 'documents', userId, companyId] as const,
  steps: (userId: string | undefined, companyId: string | null | undefined) => [...waitingKeys.all, 'crm', userId, companyId] as const,
  papers: (userId: string | undefined, companyId: string | null | undefined) => [...waitingKeys.all, 'papers', userId, companyId] as const,
  counts: (userId: string | undefined, companyId: string | null | undefined) => [...waitingKeys.all, 'counts', userId, companyId] as const,
};

/** Half-typed forms, which are read from the phone too (lib/home/left-off). */
export const leftOffKeys = {
  all: ['left-off'] as const,
  of: (userId: string | undefined, companyId: string | null | undefined) => [...leftOffKeys.all, userId, companyId] as const,
};

export const shopKeys = {
  all: ['shops'] as const,
  list: () => [...shopKeys.all, 'list'] as const,
};
