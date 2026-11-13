import { aKind } from '@/common/integrations/connection-kinds';
import { ZohoError, type ZohoAccess, type ZohoCall } from '@/common/integrations/zoho/zoho-books';
import { EgressBlockedError, egressPolicyFromEnv } from '@/common/net/safe-egress';
import type { ActionContext, ActionResult } from '../plugins/action-registry';
import type { ShopifyActionDeps } from './shopify-actions';

/** What a Zoho Books action needs: the database, the connections, the HTTP client. */
export type ZohoActionDeps = ShopifyActionDeps;

/** A failure that needs a person: recorded as FAILED, not retried. */
export const zohoFinal = (detail: string): ActionResult => ({ performed: false, detail: `zoho: ${detail}`, retryable: false });

/** A failure as the runner records it: Zoho's own errors as classified, a blocked host as BLOCKED, anything else retried. */
export function zohoFailure(err: unknown): ActionResult {
  if (err instanceof EgressBlockedError) return { performed: false, detail: `zoho: blocked: ${err.message}`, retryable: false };
  if (err instanceof ZohoError) return { performed: false, detail: `zoho: ${err.message}`, retryable: err.retryable };
  // The database, most likely: worth another attempt.
  return { performed: false, detail: `zoho: ${(err as Error).message}`, retryable: true };
}

export type ZohoOrg = { readonly id: string; readonly name: string; readonly access: ZohoAccess };

/** The Zoho Books connection a sync's params name, in the run's company, or why there is none. */
export async function zohoOrg(connections: ZohoActionDeps['connections'], name: unknown): Promise<ZohoOrg | { failed: ActionResult }> {
  if (typeof name !== 'string') return { failed: zohoFinal('no connection named') };
  const connection = await connections(name);
  if (!connection) return { failed: zohoFinal(`no connection named ${name}`) };
  if (connection.kind !== 'ZOHO_BOOKS' || !connection.zohoBooks) return { failed: zohoFinal(`${name} is ${aKind(connection.kind)} connection, not a Zoho Books one`) };
  return { id: connection.id, name, access: connection.zohoBooks };
}

/** The call settings for a Zoho Books action's run: the egress policy, the HTTP client, the token's purpose. */
export function zohoCall(deps: Pick<ZohoActionDeps, 'policy' | 'http'>, type: string, ctx: ActionContext): ZohoCall {
  return {
    policy: (deps.policy ?? (() => egressPolicyFromEnv()))(),
    deps: deps.http?.() ?? {},
    purpose: `${type} (sync ${ctx.nodeKey ?? '?'} v${ctx.workflowVersion ?? '?'}, correlation ${ctx.correlationId ?? '-'})`,
  };
}
