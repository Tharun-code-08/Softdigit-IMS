import { Injectable } from '@nestjs/common';
import type { Contract } from './contract';

/**
 * What starts a workflow (#190). Like actions and conditions, every trigger
 * declares a versioned contract, so a workflow names a trigger this release has,
 * with parameters it takes, and a typo is refused when the workflow is saved.
 */
export interface WorkflowTrigger {
  readonly type: string;
  readonly contract: Contract;
  /** Something in this release starts workflows on it. A deferred trigger is accepted but starts nothing yet. */
  readonly executable: boolean;
  /** The one workflow key this trigger starts, for a trigger whose runner looks workflows up by key. */
  readonly workflowKey?: string;
}

const deferred = (type: string, description: string): WorkflowTrigger => ({
  type,
  executable: false,
  contract: { version: 1, strict: true, params: {}, description: `${description} Not wired yet: nothing starts a workflow on it.` },
});

/**
 * The triggers this release has. invoice.due is the dunning sweep
 * (GraphDunningExecutor), which runs the company's "invoice-dunning" workflow.
 * The deferred ones are domain events the system already emits; a runner for
 * each is still to come.
 */
export const BUILTIN_TRIGGERS: readonly WorkflowTrigger[] = [
  {
    type: 'invoice.due',
    executable: true,
    workflowKey: 'invoice-dunning',
    contract: {
      version: 1,
      strict: true,
      params: {},
      description: 'An unpaid invoice approaches or passes its due date. The dunning sweep starts one thread per invoice and moves it along the graph.',
    },
  },
  deferred('invoice.paid', 'An invoice is paid in full.'),
  deferred('stock.fell-below-minimum', "A product's stock falls below its minimum level."),
  deferred('inventory-lot.expiring', 'A lot of stock nears its expiry date.'),
  deferred('purchase-order.created', 'A purchase order is created.'),
  deferred('goods-receipt.created', 'Goods are received against a purchase order.'),
];

@Injectable()
export class TriggerRegistry {
  private readonly triggers = new Map<string, WorkflowTrigger>();

  constructor() {
    for (const t of BUILTIN_TRIGGERS) this.register(t);
  }

  register(trigger: WorkflowTrigger): void {
    this.triggers.set(trigger.type, trigger);
  }

  has(type: string): boolean {
    return this.triggers.has(type);
  }

  get(type: string): WorkflowTrigger | undefined {
    return this.triggers.get(type);
  }

  /** The contract a workflow naming this trigger is checked against. */
  contractOf(type: string): Contract | undefined {
    return this.triggers.get(type)?.contract;
  }

  /** The trigger tied to this workflow key, e.g. invoice.due for "invoice-dunning". */
  forKey(key: string): WorkflowTrigger | undefined {
    return [...this.triggers.values()].find((t) => t.workflowKey === key);
  }

  /** Registered triggers: whether each starts anything yet, its version, parameters and the key it starts. */
  describe(): { type: string; executable: boolean; version: number; description: string; params: Contract['params']; strict: boolean; workflowKey: string | null }[] {
    return [...this.triggers.values()]
      .map((t) => ({
        type: t.type,
        executable: t.executable,
        version: t.contract.version,
        description: t.contract.description,
        params: t.contract.params,
        strict: t.contract.strict,
        workflowKey: t.workflowKey ?? null,
      }))
      .sort((a, b) => a.type.localeCompare(b.type));
  }
}
