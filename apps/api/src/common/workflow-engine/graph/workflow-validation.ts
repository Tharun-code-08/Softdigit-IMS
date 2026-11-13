import { RoleName } from '@prisma/client';
import { mailParamIssues } from '@/common/integrations/smtp/mail-params';
import { SMTP_SEND_ACTION } from '@/common/integrations/smtp/smtp-client';
import { plaintextCredentialFindings } from '@/modules/secret-vault/secret-vault.service';
import { validateParams, type Contract } from '../plugins/contract';
import { templateIssues } from '../plugins/payload-template';
import type { WorkflowTrigger } from '../plugins/trigger-registry';
import type { CompileError, WorkflowGraphDef } from './graph-types';

/** The actions and conditions this release has, with the contract each one takes. */
export interface WorkflowCatalog {
  readonly actions: { has(type: string): boolean; contractOf(type: string): Contract | undefined };
  readonly conditions: { has(type: string): boolean; contractOf(type: string): Contract | undefined };
}

/** The triggers this release has (TriggerRegistry). */
export interface TriggerCatalog {
  get(type: string): WorkflowTrigger | undefined;
  forKey(key: string): WorkflowTrigger | undefined;
}

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * The trigger a workflow names, checked against this release (#190): it must
 * exist, its parameters must fit its contract, a version it names must be the
 * one this release has, and a trigger tied to a workflow key (invoice.due runs
 * "invoice-dunning") must be used by that key. A workflow that names none runs
 * on the trigger its key implies, if any.
 */
export function workflowTriggerErrors(def: WorkflowGraphDef, triggers: TriggerCatalog): CompileError[] {
  const spec: unknown = def.trigger;
  if (spec === undefined) return [];
  if (!isObject(spec) || typeof spec.type !== 'string' || !spec.type) {
    return [{ code: 'BAD_TRIGGER', message: 'trigger needs a string "type"' }];
  }
  if (spec.version !== undefined && !Number.isInteger(spec.version)) {
    return [{ code: 'BAD_TRIGGER', message: 'trigger.version must be an integer' }];
  }
  if (spec.params !== undefined && !isObject(spec.params)) {
    return [{ code: 'BAD_TRIGGER', message: 'trigger.params must be an object' }];
  }
  const trigger = triggers.get(spec.type);
  if (!trigger) return [{ code: 'UNKNOWN_TRIGGER', message: `Unknown trigger "${spec.type}"` }];
  const errors: CompileError[] = [];
  if (spec.version !== undefined && spec.version !== trigger.contract.version) {
    errors.push({
      code: 'TRIGGER_VERSION',
      message: `Trigger "${spec.type}" is version ${trigger.contract.version} in this release; the workflow was written for version ${String(spec.version)}`,
    });
  }
  if (trigger.workflowKey && trigger.workflowKey !== def.key) {
    errors.push({ code: 'TRIGGER_KEY', message: `Trigger "${spec.type}" starts only the workflow "${trigger.workflowKey}"` });
  }
  const implied = triggers.forKey(def.key);
  if (implied && implied.type !== spec.type) {
    errors.push({ code: 'TRIGGER_KEY', message: `The workflow "${def.key}" is started by the "${implied.type}" trigger` });
  }
  errors.push(
    ...validateParams(trigger.contract, spec.params as Record<string, unknown> | undefined, `Trigger "${spec.type}"`).map((i) => ({ code: i.code, message: i.message })),
  );
  return errors;
}

/** The trigger a workflow runs on: the one it names, else the one its key implies. */
export function effectiveTrigger(def: Pick<WorkflowGraphDef, 'key' | 'trigger'>, triggers: TriggerCatalog): WorkflowTrigger | undefined {
  return typeof def.trigger?.type === 'string' ? triggers.get(def.trigger.type) : triggers.forKey(def.key);
}

const ROLES = new Set<unknown>(Object.values(RoleName));

/**
 * What the compiler leaves to the plugins. The compiler checks the graph's shape only, and at
 * run time an unknown condition evaluates to false and an unknown action does nothing, so a typo
 * would fail silently. Every action and condition must exist in this release and its parameters
 * must fit its contract (#190); a webhook names a url or a connection, and keeps credentials in
 * the secret vault (#195); an email names real addresses and known fields (#195); an approval asks
 * a real role. Run it on a graph that compiles.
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
      // A body template: only known fields, no secrets, within size limits (#195).
      if (p.body !== undefined) {
        const issues = templateIssues(p.body);
        if (issues.length) return issues.map((i) => ({ code: i.code, nodeKey: node.key, message: i.message }));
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
    // An email: real addresses, and a subject and text with known fields and no secret (#195).
    if (action === SMTP_SEND_ACTION) {
      const issues = mailParamIssues(node.action!.params);
      if (issues.length) return issues.map((i) => ({ code: i.code, nodeKey: node.key, message: i.message }));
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

/** The kind of connection each action that names one needs: a webhook posts to a REST API, an email leaves through a mail server. */
export const ACTION_CONNECTION_KIND: Readonly<Record<string, { kind: string; needs: string }>> = {
  webhook: { kind: 'REST', needs: 'a webhook needs a REST connection' },
  [SMTP_SEND_ACTION]: { kind: 'SMTP', needs: 'an email needs an SMTP connection' },
};

/** The integration connections the graph's webhook and email nodes name, each once with the action that names it. */
export function connectionUses(def: WorkflowGraphDef): { name: string; action: string }[] {
  const uses = new Map<string, { name: string; action: string }>();
  for (const node of def.nodes) {
    const action = node.action?.type;
    const name = node.action?.params?.connection;
    if (action && action in ACTION_CONNECTION_KIND && typeof name === 'string') uses.set(JSON.stringify([action, name]), { name, action });
  }
  return [...uses.values()];
}
