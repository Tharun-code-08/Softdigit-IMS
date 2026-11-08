import { RoleName } from '@prisma/client';
import { plaintextCredentialFindings } from '@/modules/secret-vault/secret-vault.service';
import { validateParams, type Contract } from '../plugins/contract';
import type { CompileError, WorkflowGraphDef } from './graph-types';

/** The actions and conditions this release has, with the contract each one takes. */
export interface WorkflowCatalog {
  readonly actions: { has(type: string): boolean; contractOf(type: string): Contract | undefined };
  readonly conditions: { has(type: string): boolean; contractOf(type: string): Contract | undefined };
}

const ROLES = new Set<unknown>(Object.values(RoleName));

/**
 * What the compiler leaves to the plugins. The compiler checks the graph's shape only, and at
 * run time an unknown condition evaluates to false and an unknown action does nothing, so a typo
 * would fail silently. Every action and condition must exist in this release and its parameters
 * must fit its contract (#190); a webhook names a url or a connection, and keeps credentials in
 * the secret vault (#195); an approval asks a real role. Run it on a graph that compiles.
 */
export function workflowNodeErrors(def: WorkflowGraphDef, catalog: WorkflowCatalog): CompileError[] {
  return def.nodes.flatMap((node): CompileError[] => {
    const action = node.action?.type;
    const condition = node.condition?.type;
    if (action && !catalog.actions.has(action)) {
      return [{ code: 'UNKNOWN_ACTION', nodeKey: node.key, message: `Unknown action "${action}"` }];
    }
    if (action === 'webhook') {
      const p = node.action!.params ?? {};
      if (typeof p.connection === 'string' && p.url !== undefined) {
        return [{ code: 'BAD_WEBHOOK', nodeKey: node.key, message: 'A webhook names either a url or a connection, not both' }];
      }
      if (p.path !== undefined && (typeof p.path !== 'string' || !p.path.startsWith('/'))) {
        return [{ code: 'BAD_WEBHOOK', nodeKey: node.key, message: 'A webhook path starts with "/"' }];
      }
      // A connection's path is checked as part of a URL, so a token in its query string is found too.
      const url = typeof p.connection === 'string' ? `https://connection.invalid${typeof p.path === 'string' ? p.path : ''}` : p.url;
      const found = plaintextCredentialFindings({ ...p, url });
      if (found.length) {
        return [{
          code: 'PLAINTEXT_CREDENTIAL',
          nodeKey: node.key,
          message: `Store credentials in the secret vault and refer to them as {{secret:NAME}}: ${found.join(', ')}`,
        }];
      }
    }
    const approverRole = action === 'approval' ? node.action!.params?.approverRole : undefined;
    if (approverRole !== undefined && !ROLES.has(approverRole)) {
      return [{ code: 'UNKNOWN_ROLE', nodeKey: node.key, message: `Unknown approver role "${String(approverRole)}"` }];
    }
    if (condition && !catalog.conditions.has(condition)) {
      return [{ code: 'UNKNOWN_CONDITION', nodeKey: node.key, message: `Unknown condition "${condition}"` }];
    }
    const issues = [
      ...(action ? validateParams(catalog.actions.contractOf(action)!, node.action!.params, `Action "${action}"`) : []),
      ...(condition ? validateParams(catalog.conditions.contractOf(condition)!, node.condition!.params, `Condition "${condition}"`) : []),
    ];
    return issues.map((issue) => ({ code: issue.code, nodeKey: node.key, message: issue.message }));
  });
}

/** The integration connections the graph's webhook nodes name, each once. */
export function connectionNames(def: WorkflowGraphDef): string[] {
  const names = def.nodes
    .filter((node) => node.action?.type === 'webhook' && typeof node.action.params?.connection === 'string')
    .map((node) => String(node.action!.params!.connection));
  return [...new Set(names)];
}
