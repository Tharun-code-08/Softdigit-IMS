import { Injectable, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { WorkflowRegistryService } from '../graph/workflow-registry.service';
import { driveWorkflow, RuntimeContext } from '../graph/workflow-runtime';
import { CompiledWorkflow, ConditionSpec, WorkflowGraphDef } from '../graph/graph-types';
import { compileWorkflow } from '../graph/workflow-compiler';

/**
 * Simulation engine (Plan §10 "Simulation Engine"). Dry-runs a workflow over a
 * hypothetical scenario and returns the timeline it *would* produce. **No
 * messages are sent** and nothing is persisted — this is the "what happens if
 * this invoice goes N days overdue and is never paid?" preview.
 */
export interface SimulationScenario {
  readonly companyId: string;
  readonly workflowKey?: string; // defaults to "invoice-dunning"
  readonly startAt?: Date;
  /** Day (relative to start) the invoice is paid; omit = never paid. */
  readonly paidOnDay?: number;
  /** Day the customer replies; omit = never. */
  readonly repliedOnDay?: number;
  /**
   * An unpublished draft to dry-run instead of the published workflow, so the
   * designer can show what a change would do before it goes live. It must
   * compile; nothing is saved.
   */
  readonly graph?: WorkflowGraphDef;
}

export interface SimulatedStep {
  readonly day: number;
  readonly at: string;
  readonly kind: string;
  readonly nodeKey: string;
  readonly detail: string;
}

@Injectable()
export class SimulationService {
  constructor(private readonly registry: WorkflowRegistryService) {}

  async simulate(scenario: SimulationScenario): Promise<SimulatedStep[]> {
    const key = scenario.workflowKey ?? 'invoice-dunning';
    const workflow = scenario.graph !== undefined ? compileDraft(scenario.graph, key) : await this.published(scenario.companyId, key);

    const start = scenario.startAt ?? new Date();
    const dayMs = 24 * 60 * 60 * 1000;
    const dayOf = (d: Date) => Math.round((d.getTime() - start.getTime()) / dayMs);

    const makeContext = (now: Date): RuntimeContext => ({
      now,
      evalCondition: (spec: ConditionSpec) => this.evalScenario(spec, dayOf(now), scenario),
    });

    const steps = driveWorkflow(workflow, makeContext, { start });
    return steps.map((s) => ({
      day: dayOf(s.at),
      at: s.at.toISOString(),
      kind: s.result.kind,
      nodeKey: s.result.nodeKey,
      detail: this.describe(s.result),
    }));
  }

  private async published(companyId: string, key: string): Promise<CompiledWorkflow> {
    const published = await this.registry.getPublished(companyId, key);
    if (!published) throw new NotFoundException(`No published workflow "${key}".`);
    return published.workflow;
  }

  private evalScenario(spec: ConditionSpec, day: number, scenario: SimulationScenario): boolean {
    switch (spec.type) {
      case 'invoice.paid':
        return scenario.paidOnDay !== undefined && day >= scenario.paidOnDay;
      case 'customer.replied':
        return scenario.repliedOnDay !== undefined && day >= scenario.repliedOnDay;
      default:
        return false;
    }
  }

  private describe(result: { kind: string } & Record<string, unknown>): string {
    if (result.kind === 'ACTION') {
      const action = result.action as { tone?: string; channel?: string } | undefined;
      return `send ${action?.tone ?? ''} via ${action?.channel ?? 'AUTO'}`.trim();
    }
    if (result.kind === 'ESCALATE') return `escalate to ${String(result.escalateTo)}`;
    if (result.kind === 'WAIT') return `wait until ${String((result.resumeAt as Date)?.toISOString?.() ?? '')}`;
    if (result.kind === 'TERMINAL') return `closed: ${String(result.reason)}`;
    return '';
  }
}

/** A draft compiled as publishing would; one that doesn't compile can't be previewed. */
function compileDraft(graph: WorkflowGraphDef, key: string): CompiledWorkflow {
  const def = typeof graph === 'object' && graph !== null ? { ...graph, key } : graph;
  const compiled = compileWorkflow(def as WorkflowGraphDef);
  if (compiled.ok) return compiled.workflow;
  throw new UnprocessableEntityException({
    code: 'WORKFLOW_INVALID',
    message: `Cannot preview this draft: it has ${compiled.errors.length} problem(s)`,
    details: compiled.errors,
  });
}
