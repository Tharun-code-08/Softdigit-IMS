import { isConnectorAction } from '@/common/integrations/integration-versions';

/** Where a connector action was sent, as recorded on its execution row (#195). */
export interface ExecutionTarget {
  /** The saved integration connection the node names, if it names one. */
  readonly connection: string | null;
  /**
   * The destination without credentials. For a URL this is its origin and path, without the
   * query string or user info. For a connection it is the path appended to the connection's
   * base URL.
   */
  readonly target: string | null;
}

const NONE: ExecutionTarget = { connection: null, target: null };

/** Records only what is safe to show in the execution history: never a query string or a secret. */
export function executionTarget(actionType: string, params: Readonly<Record<string, unknown>> | undefined): ExecutionTarget {
  // An adapter's run (#195): its connection, and for Shopify stock the location it sets, for an email who it is to.
  if (actionType !== 'webhook' && isConnectorAction(actionType) && params && typeof params.connection === 'string') {
    const target = typeof params.locationId === 'string' ? params.locationId.slice(0, 100) : typeof params.to === 'string' ? params.to.slice(0, 500) : null;
    return { connection: params.connection.slice(0, 64), target };
  }
  if (actionType !== 'webhook' || !params) return NONE;
  if (typeof params.connection === 'string') {
    const path = typeof params.path === 'string' ? params.path.split(/[?#]/)[0] : '';
    return { connection: params.connection.slice(0, 64), target: path ? path.slice(0, 500) : null };
  }
  if (typeof params.url !== 'string') return NONE;
  try {
    const url = new URL(params.url);
    return { connection: null, target: `${url.protocol}//${url.host}${url.pathname}`.slice(0, 500) };
  } catch {
    return NONE;
  }
}
