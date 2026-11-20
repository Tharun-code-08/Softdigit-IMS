import { SHOPIFY_API_VERSION } from './shopify/shopify-admin';
import { WOO_API_PATH } from './woocommerce/woocommerce-rest';
import { RAZORPAY_API_VERSION } from './razorpay/razorpay-api';
import { ZOHO_BOOKS_API_VERSION } from './zoho/zoho-books';
import { GOOGLE_SHEETS_API_VERSION } from './google-sheets/google-sheets-api';

/**
 * The versions of the Integration Hub's surface (#195), so an integrator knows what it builds
 * against and what will not change under it.
 *
 * - The hub's REST API is v1, under /api/v1/integrations. Within a version, changes only add:
 *   new fields, routes and values may appear; none is removed, renamed or given another meaning.
 *   A change that would break goes in a new version, offered beside the old one.
 * - A webhook carries the version of its delivery contract in a header, and the default body carries
 *   it too. A receiver that sees a version it does not know should refuse the delivery, not guess.
 * - Each adapter is built against one version of its system's API, pinned in its client.
 */
export const INTEGRATION_API_VERSION = 'v1';
/** The webhook delivery contract: its headers, and the default body `{ version, event, context }`. */
export const WEBHOOK_PAYLOAD_VERSION = 1;
export const WEBHOOK_VERSION_HEADER = 'X-SoftdigitIMS-Webhook-Version';

/** The external API each adapter speaks, by connection kind, as its client pins it. */
export const ADAPTER_API_VERSIONS: Readonly<Record<string, { readonly api: string; readonly version: string }>> = {
  SHOPIFY: { api: 'Shopify Admin GraphQL API', version: SHOPIFY_API_VERSION },
  WOOCOMMERCE: { api: 'WooCommerce REST API', version: WOO_API_PATH.slice(WOO_API_PATH.lastIndexOf('/') + 1) },
  ZOHO_BOOKS: { api: 'Zoho Books API', version: ZOHO_BOOKS_API_VERSION },
  RAZORPAY: { api: 'Razorpay API', version: RAZORPAY_API_VERSION },
  GOOGLE_SHEETS: { api: 'Google Sheets API', version: GOOGLE_SHEETS_API_VERSION },
};

/** The action types of the adapters, by prefix: each one reaches a connection of its kind. */
export const ADAPTER_ACTION_PREFIXES = ['shopify.', 'woocommerce.', 'zoho.', 'smtp.', 'razorpay.', 'google-sheets.'] as const;

/** A connector action: a webhook, or an adapter's. */
export const isConnectorAction = (type: string) => type === 'webhook' || ADAPTER_ACTION_PREFIXES.some((p) => type.startsWith(p));

export type IntegrationVersions = {
  readonly api: { readonly version: string; readonly basePath: string };
  readonly webhook: { readonly version: number; readonly header: string };
  readonly adapters: typeof ADAPTER_API_VERSIONS;
  readonly actions: readonly { readonly type: string; readonly version: number; readonly executable: boolean }[];
};

/** What GET /integrations/versions answers: the hub's, the webhook's and each adapter's version, and each connector action's contract version. */
export function integrationVersions(actions: readonly { type: string; version: number; executable: boolean }[]): IntegrationVersions {
  return {
    api: { version: INTEGRATION_API_VERSION, basePath: `/api/${INTEGRATION_API_VERSION}/integrations` },
    webhook: { version: WEBHOOK_PAYLOAD_VERSION, header: WEBHOOK_VERSION_HEADER },
    adapters: ADAPTER_API_VERSIONS,
    actions: actions.filter((a) => isConnectorAction(a.type)).map((a) => ({ type: a.type, version: a.version, executable: a.executable })),
  };
}
