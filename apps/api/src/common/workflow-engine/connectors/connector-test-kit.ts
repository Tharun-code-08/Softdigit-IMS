import { DEFAULT_EGRESS_LIMITS, type EgressPolicy, type SafePostDeps } from '@/common/net/safe-egress';
import type { ActionContext, ActionResult, WorkflowAction } from '../plugins/action-registry';
import { OPEN_CONTRACT, validateParams } from '../plugins/contract';

/**
 * Test kit for connector actions (E12, #190). It runs an action the way the
 * connector runner does, against fake DNS and HTTP, and checks the parameters
 * against the action's own contract first, so a test cannot pass with
 * parameters a saved workflow would be refused for.
 *
 *   const http = fakeHttp([{ status: 200 }]);
 *   const res = await runConnector(new WebhookAction(policyFor('hooks.example.com'), http.deps), { url: 'https://hooks.example.com/in' });
 *   expect(res.performed).toBe(true);
 *   expect(http.requests[0].url).toBe('https://hooks.example.com/in');
 */

export const TEST_CONTEXT: ActionContext = { companyId: '00000000-0000-4000-8000-000000000001', correlationId: '00000000-0000-4000-8000-0000000000c1', nodeKey: 'node-1', workflowVersion: 1 };

/** An egress policy allowing exactly these hosts. */
export function policyFor(...hosts: string[]): () => EgressPolicy {
  return () => ({ ...DEFAULT_EGRESS_LIMITS, allowedHosts: hosts });
}

type Reply = { status: number; location?: string } | { error: string };
type SentRequest = { method: string; url: string; headers: Record<string, string>; body?: string };

/**
 * Fake DNS (every host resolves to a public address) and HTTP that answers
 * from `replies` in order and records every request it was sent.
 */
export function fakeHttp(replies: Reply[], address = '93.184.216.34') {
  const requests: SentRequest[] = [];
  let i = 0;
  const deps: SafePostDeps = {
    resolve: async () => [{ address, family: address.includes(':') ? 6 : 4 }],
    fetch: (async (url: URL | string, init: { method: string; headers: Record<string, string>; body?: string }) => {
      requests.push({ method: init.method, url: String(url), headers: init.headers, body: init.body });
      const reply = replies[Math.min(i++, replies.length - 1)];
      if ('error' in reply) throw new Error(reply.error);
      return { status: reply.status, headers: new Headers(reply.location ? { location: reply.location } : {}), body: null };
    }) as never,
  };
  return { deps, requests };
}

/** Validate `params` against the action's contract, then run it. Throws on a contract violation. */
export async function runConnector(
  action: WorkflowAction,
  params: Readonly<Record<string, unknown>> = {},
  ctx: Partial<ActionContext> = {},
): Promise<ActionResult> {
  const issues = validateParams(action.contract ?? OPEN_CONTRACT, params, `Action "${action.type}"`);
  if (issues.length) throw new Error(`Invalid params: ${issues.map((x) => x.message).join('; ')}`);
  return action.execute({ ...TEST_CONTEXT, ...ctx }, params);
}
