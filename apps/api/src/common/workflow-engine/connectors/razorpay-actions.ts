import { aKind } from '@/common/integrations/connection-kinds';
import { RazorpayError, type RazorpayAccess, type RazorpayCall } from '@/common/integrations/razorpay/razorpay-api';
import { EgressBlockedError, egressPolicyFromEnv } from '@/common/net/safe-egress';
import type { ActionContext, ActionResult } from '../plugins/action-registry';
import type { ShopifyActionDeps } from './shopify-actions';

/** What a Razorpay action needs: the same as a Shopify one (the database, the connections, the HTTP client). */
export type RazorpayActionDeps = ShopifyActionDeps;

/** A failure that needs a person: recorded as FAILED, not retried. */
export const razorpayFinal = (detail: string): ActionResult => ({ performed: false, detail: `razorpay: ${detail}`, retryable: false });

/** A failure as the runner records it: Razorpay's own errors as classified, a blocked call as BLOCKED, anything else retried. */
export function razorpayFailure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `razorpay: blocked: ${err.message}`, retryable: false };
  if (err instanceof RazorpayError) return { performed: false, detail: `razorpay: ${err.message}`, retryable: err.retryable };
  // The database, most likely: worth another attempt.
  return { performed: false, detail: `razorpay: ${(err as Error).message}`, retryable: true };
}

/** The Razorpay connection a sync's params name, in the run's company, or why there is none. */
export type RazorpayAccount = { readonly id: string; readonly name: string; readonly access: RazorpayAccess };

export async function razorpayAccount(connections: RazorpayActionDeps['connections'], name: unknown): Promise<RazorpayAccount | { failed: ActionResult }> {
  if (typeof name !== 'string') return { failed: razorpayFinal('no connection named') };
  const connection = await connections(name);
  if (!connection) return { failed: razorpayFinal(`no connection named ${name}`) };
  if (connection.kind !== 'RAZORPAY' || !connection.razorpay) return { failed: razorpayFinal(`${name} is ${aKind(connection.kind)} connection, not a Razorpay one`) };
  return { id: connection.id, name, access: connection.razorpay };
}

/** The API call settings for a Razorpay action's run: the egress policy, the HTTP client, the key's purpose. */
export function razorpayCall(deps: Pick<RazorpayActionDeps, 'policy' | 'http'>, type: string, ctx: ActionContext): RazorpayCall {
  return {
    policy: (deps.policy ?? (() => egressPolicyFromEnv()))(),
    deps: deps.http?.() ?? {},
    purpose: `${type} (sync ${ctx.nodeKey ?? '?'} v${ctx.workflowVersion ?? '?'}, correlation ${ctx.correlationId ?? '-'})`,
  };
}

/** Rupees, as a message shows them: ₹1,234.50. */
export const rupees = (paise: number) => `₹${(paise / 100).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
