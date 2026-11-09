import { WooError, type WooAccess, type WooCall } from '@/common/integrations/woocommerce/woocommerce-rest';
import { EgressBlockedError, egressPolicyFromEnv } from '@/common/net/safe-egress';
import type { ActionContext, ActionResult } from '../plugins/action-registry';
import type { ShopifyActionDeps } from './shopify-actions';

/** What a WooCommerce action needs: the same as a Shopify one (the database, the connections, the HTTP client). */
export type WooActionDeps = ShopifyActionDeps;

/** A failure that needs a person: recorded as FAILED, not retried. */
export const wooFinal = (detail: string): ActionResult => ({ performed: false, detail: `woocommerce: ${detail}`, retryable: false });

/** A failure as the runner records it: the store's own errors as classified, a blocked store as BLOCKED, anything else retried. */
export function wooFailure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `woocommerce: blocked: ${err.message}`, retryable: false };
  if (err instanceof WooError) return { performed: false, detail: `woocommerce: ${err.message}`, retryable: err.retryable };
  // The database, most likely: worth another attempt.
  return { performed: false, detail: `woocommerce: ${(err as Error).message}`, retryable: true };
}

/** The WooCommerce connection a sync's params name, in the run's company, or why there is none. */
export async function wooStore(connections: WooActionDeps['connections'], name: unknown): Promise<{ id: string; name: string; access: WooAccess } | { failed: ActionResult }> {
  if (typeof name !== 'string') return { failed: wooFinal('no connection named') };
  const connection = await connections(name);
  if (!connection) return { failed: wooFinal(`no connection named ${name}`) };
  if (connection.kind !== 'WOOCOMMERCE' || !connection.woocommerce) return { failed: wooFinal(`${name} is a ${connection.kind} connection, not a WooCommerce one`) };
  return { id: connection.id, name, access: connection.woocommerce };
}

/** The REST call settings for a WooCommerce action's run: the egress policy, the HTTP client, the key's purpose. */
export function wooCall(deps: Pick<WooActionDeps, 'policy' | 'http'>, type: string, ctx: ActionContext): WooCall {
  return {
    policy: (deps.policy ?? (() => egressPolicyFromEnv()))(),
    deps: deps.http?.() ?? {},
    purpose: `${type} (sync ${ctx.nodeKey ?? '?'} v${ctx.workflowVersion ?? '?'}, correlation ${ctx.correlationId ?? '-'})`,
  };
}
