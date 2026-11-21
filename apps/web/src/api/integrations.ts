import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';

/**
 * The Integration Hub API (#195): connections, vault secrets, syncs and the
 * history of what they did. Every route needs `api:manage`; changes also need
 * a plan with integrations.
 */

export type ConnectionKind = 'REST' | 'SHOPIFY' | 'WOOCOMMERCE' | 'ZOHO_BOOKS' | 'SMTP' | 'RAZORPAY' | 'GOOGLE_SHEETS';

export type Connection = {
  id: string;
  name: string;
  kind: ConnectionKind;
  baseUrl: string;
  testPath: string | null;
  headers: Record<string, string>;
  auth: {
    type: string;
    clientId?: string;
    clientSecret?: string;
    tokenUrl?: string;
    consumerKey?: string;
    consumerSecret?: string;
    organizationId?: string;
    refreshToken?: string;
    username?: string;
    password?: string;
    clientEmail?: string;
    privateKey?: string;
  } | null;
  lastTestedAt: string | null;
  lastTestOk: boolean | null;
  lastTestDetail: string | null;
  lastRun: { id: string; status: string; detail: string | null; at: string } | null;
};

export type ConnectionTest = { ok: boolean; status: number | null; latencyMs: number; detail: string };

export type Secret = { name: string; version: number; lastUsedAt: string | null; createdAt: string; updatedAt: string };

export type SyncEntity = 'invoice' | 'product' | 'stock' | 'order' | 'payment' | 'settlement';

/** Syncs that read the other system instead of sending our changes: they have nothing to send again. */
export const INBOUND_SYNC_ENTITIES: readonly SyncEntity[] = ['order', 'payment', 'settlement'];

/** Whether a sync reads the other system: an order, payment or statement import, or products from a Google Sheets tab. */
export const isInboundSync = (entity: string, kind?: string) =>
  INBOUND_SYNC_ENTITIES.includes(entity as SyncEntity) || (kind === 'GOOGLE_SHEETS' && entity === 'product');

export type Sync = {
  id: string;
  name: string;
  connection: string;
  entity: SyncEntity;
  path: string | null;
  options: { shopId?: string; locationId?: string; taxes?: Record<string, string>; shopIds?: string[]; spreadsheetId?: string; sheet?: string } | null;
  intervalMinutes: number;
  enabled: boolean;
  version: number;
  cursorAt: string | null;
  nextRunAt: string;
  lastRunAt: string | null;
  lastQueued: number | null;
  lastDetail: string | null;
};

/** One of a Zoho Books organization's taxes: a tax, or a group of them (CGST + SGST). */
export type ZohoTax = { taxId: string; name: string; percentage: number; type: string; specificType: string | null };

export type ExecutionStatus = 'PENDING' | 'SUCCEEDED' | 'RETRYING' | 'FAILED' | 'BLOCKED' | 'NOT_ENTITLED';

export type Execution = {
  id: string;
  status: ExecutionStatus;
  actionType: string;
  connection: string | null;
  target: string | null;
  attempts: number;
  detail: string | null;
  retry: { attempts: number; nextAttemptAt: string | null; gaveUp: boolean } | null;
  workflow: { key: string; version: number; nodeKey: string };
  updatedAt: string;
};

/** What a sync of each entity sends, by its connection's kind: the first is the default (as the API decides). */
export const SYNC_ENTITIES: Record<ConnectionKind, { value: SyncEntity; label: string }[]> = {
  REST: [{ value: 'invoice', label: 'Invoices, as webhooks' }],
  SHOPIFY: [
    { value: 'product', label: 'Products out' },
    { value: 'stock', label: 'Stock levels out' },
    { value: 'order', label: 'Orders in, as sales orders' },
    { value: 'invoice', label: 'Invoices out, as orders' },
  ],
  WOOCOMMERCE: [
    { value: 'product', label: 'Products out' },
    { value: 'stock', label: 'Stock levels out' },
    { value: 'order', label: 'Orders in, as sales orders' },
    { value: 'invoice', label: 'Invoices out, as orders' },
  ],
  ZOHO_BOOKS: [{ value: 'invoice', label: 'Invoices out, as invoices' }],
  RAZORPAY: [
    { value: 'invoice', label: 'Invoices out, as payment links' },
    { value: 'payment', label: 'Payments in, as receipts' },
    { value: 'settlement', label: 'Statement in, to its clearing bank account' },
  ],
  GOOGLE_SHEETS: [
    { value: 'invoice', label: 'Invoices out, a row each' },
    { value: 'stock', label: "A shop's stock levels out" },
    { value: 'product', label: 'Products in, from rows' },
  ],
  // A mail server takes no syncs: a workflow's email step uses it.
  SMTP: [],
};

/** The tab a Google Sheets sync keeps when none is named (as the API decides). */
export const GOOGLE_SHEETS_DEFAULT_TAB: Partial<Record<SyncEntity, string>> = { invoice: 'Invoices', stock: 'Stock', product: 'Products' };

/** Whether a connection of this kind can take a sync. */
export const takesSyncs = (kind: string) => (SYNC_ENTITIES[kind as ConnectionKind] ?? []).length > 0;

/** The scopes a Zoho Books Self Client's grant code needs for the test and the invoice sync. */
export const ZOHO_SCOPES =
  'ZohoBooks.settings.READ,ZohoBooks.settings.CREATE,ZohoBooks.contacts.READ,ZohoBooks.contacts.CREATE,ZohoBooks.invoices.READ,ZohoBooks.invoices.CREATE,ZohoBooks.customerpayments.CREATE';

/** What the hub calls each kind of connection. */
export const CONNECTION_KIND_LABELS: Record<ConnectionKind, string> = {
  REST: 'REST',
  SHOPIFY: 'Shopify',
  WOOCOMMERCE: 'WooCommerce',
  ZOHO_BOOKS: 'Zoho Books',
  SMTP: 'Mail server',
  RAZORPAY: 'Razorpay',
  GOOGLE_SHEETS: 'Google Sheets',
};

/** Razorpay's API host: a Razorpay connection's address, which the API checks. */
export const RAZORPAY_API_URL = 'https://api.razorpay.com';

/** Google's Sheets API host: a Google Sheets connection's address, which the API checks. */
export const GOOGLE_SHEETS_API_URL = 'https://sheets.googleapis.com';

/** The ports a mail server connection may use, with how each is secured. */
export const SMTP_PORTS: { value: string; label: string; secure: boolean }[] = [
  { value: '587', label: '587, STARTTLS', secure: false },
  { value: '465', label: '465, TLS', secure: true },
  { value: '2525', label: '2525, STARTTLS', secure: false },
  { value: '25', label: '25, STARTTLS', secure: false },
];

/** Zoho Books' data centres with an Accounts server, by the domain of their API: what the hub offers. */
export const ZOHO_DATA_CENTRES: { value: string; label: string }[] = [
  { value: 'in', label: 'India (zoho.in)' },
  { value: 'com', label: 'United States (zoho.com)' },
  { value: 'eu', label: 'Europe (zoho.eu)' },
  { value: 'com.au', label: 'Australia (zoho.com.au)' },
  { value: 'jp', label: 'Japan (zoho.jp)' },
  { value: 'ca', label: 'Canada (zohocloud.ca)' },
  { value: 'sa', label: 'Saudi Arabia (zoho.sa)' },
  { value: 'ae', label: 'United Arab Emirates (zoho.ae)' },
];

/** An execution a person can run again once its cause is fixed. */
export const isRetryable = (e: Pick<Execution, 'status' | 'retry'>) =>
  e.status === 'FAILED' || e.status === 'BLOCKED' || e.status === 'NOT_ENTITLED' || (e.status === 'RETRYING' && Boolean(e.retry?.gaveUp));

export const integrationKeys = {
  all: ['integrations'] as const,
  connections: ['integrations', 'connections'] as const,
  secrets: ['integrations', 'secrets'] as const,
  syncs: ['integrations', 'syncs'] as const,
  executions: ['integrations', 'executions'] as const,
  locations: (connection: string) => ['integrations', 'locations', connection] as const,
  zohoTaxes: (connection: string) => ['integrations', 'zoho-taxes', connection] as const,
  bankAccounts: ['integrations', 'bank-accounts'] as const,
};

/** A company bank account, as a settlement sync offers it for its clearing account. */
export type SyncBankAccount = { id: string; bankName: string; accountNumber: string; isActive: boolean };

const data = <T>(res: { data?: { data?: T } & T }) => apiData(res) as T;
const name = (n: string) => encodeURIComponent(n);

export const integrationsApi = {
  connections: async () => data<Connection[]>(await api.get('/integrations/connections')),
  createConnection: async (connectionName: string, body: Record<string, unknown>) => data<Connection>(await api.put(`/integrations/connections/${name(connectionName)}`, body)),
  testConnection: async (connectionName: string) => data<ConnectionTest>(await api.post(`/integrations/connections/${name(connectionName)}/test`)),
  deleteConnection: async (connectionName: string) => {
    await api.delete(`/integrations/connections/${name(connectionName)}`);
  },
  locations: async (connectionName: string) => data<{ id: string; name: string }[]>(await api.get(`/integrations/connections/${name(connectionName)}/locations`)),
  zohoTaxes: async (connectionName: string) => data<ZohoTax[]>(await api.get(`/integrations/connections/${name(connectionName)}/zoho-taxes`)),
  /** The company's bank accounts, for a settlement sync's clearing account. */
  bankAccounts: async () => data<SyncBankAccount[]>(await api.get('/accounting/bank-accounts')),
  zohoGrant: async (connectionName: string, code: string) => data<{ secret: string; version: number }>(await api.post(`/integrations/connections/${name(connectionName)}/zoho-grant`, { code })),

  secrets: async () => data<Secret[]>(await api.get('/integrations/secrets')),
  putSecret: async (secretName: string, value: string) => data<Secret>(await api.put(`/integrations/secrets/${name(secretName)}`, { value })),
  deleteSecret: async (secretName: string) => {
    await api.delete(`/integrations/secrets/${name(secretName)}`);
  },

  syncs: async () => data<Sync[]>(await api.get('/integrations/syncs')),
  createSync: async (syncName: string, body: Record<string, unknown>) => data<Sync>(await api.put(`/integrations/syncs/${name(syncName)}`, body)),
  updateSync: async (syncName: string, body: Record<string, unknown>) => data<Sync>(await api.patch(`/integrations/syncs/${name(syncName)}`, body)),
  runSync: async (syncName: string) => data<Sync>(await api.post(`/integrations/syncs/${name(syncName)}/run`)),
  resetSync: async (syncName: string, from: 'all' | 'now') => data<Sync>(await api.post(`/integrations/syncs/${name(syncName)}/reset`, { from })),
  deleteSync: async (syncName: string) => {
    await api.delete(`/integrations/syncs/${name(syncName)}`);
  },

  executions: async () => data<{ items: Execution[] }>(await api.get('/integrations/executions', { params: { take: 25 } })).items,
  retryExecution: async (id: string) => data<Execution>(await api.post(`/integrations/executions/${id}/retry`)),
};
