import { NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { INVOICE_DUNNING_GRAPH } from '../graph/default-workflows';
import { compileWorkflow } from '../graph/workflow-compiler';
import type { WorkflowGraphDef } from '../graph/graph-types';
import type { WorkflowRegistryService } from '../graph/workflow-registry.service';
import { SimulationService } from './simulation.service';

const compiledDefault = (() => {
  const result = compileWorkflow(INVOICE_DUNNING_GRAPH);
  if (!result.ok) throw new Error('default workflow does not compile');
  return result.workflow;
})();

function service(published: unknown = { graphId: 'g', version: 1, workflow: compiledDefault }) {
  const getPublished = jest.fn().mockResolvedValue(published);
  return { sim: new SimulationService({ getPublished } as unknown as WorkflowRegistryService), getPublished };
}

const draft: WorkflowGraphDef = {
  key: 'ignored',
  name: 'Short plan',
  nodes: [
    { key: 'start', kind: 'ENTRY' },
    { key: 'nudge', kind: 'ACTION', action: { type: 'notify.customer', channel: 'AUTO', tone: 'friendly' } },
    { key: 'pause', kind: 'WAIT', waitHours: 48 },
    { key: 'paid', kind: 'CONDITION', condition: { type: 'invoice.paid' } },
    { key: 'done', kind: 'TERMINAL', terminalReason: 'paid' },
    { key: 'boss', kind: 'ESCALATE', escalateTo: 'OWNER' },
    { key: 'stuck', kind: 'TERMINAL', terminalReason: 'unresolved' },
  ],
  edges: [
    { from: 'start', to: 'nudge' },
    { from: 'nudge', to: 'pause' },
    { from: 'pause', to: 'paid' },
    { from: 'paid', to: 'done', when: true },
    { from: 'paid', to: 'boss', when: false },
    { from: 'boss', to: 'stuck' },
  ],
};

describe('SimulationService', () => {
  const startAt = new Date('2026-01-01T00:00:00Z');

  it('dry-runs the published workflow when no draft is given', async () => {
    const { sim, getPublished } = service();
    const steps = await sim.simulate({ companyId: 'c1', startAt });
    expect(getPublished).toHaveBeenCalledWith('c1', 'invoice-dunning');
    expect(steps.at(-1)).toMatchObject({ kind: 'TERMINAL', nodeKey: 'close-unresolved' });
  });

  it('dry-runs a draft instead, without reading the published workflow', async () => {
    const { sim, getPublished } = service();
    const steps = await sim.simulate({ companyId: 'c1', startAt, graph: draft });
    expect(getPublished).not.toHaveBeenCalled();
    // Start and check steps pass straight through, so only what happens is listed.
    expect(steps.map((s) => s.nodeKey)).toEqual(['nudge', 'pause', 'boss', 'stuck']);
    expect(steps.find((s) => s.nodeKey === 'boss')?.day).toBe(2);
  });

  it('follows the paid branch of a draft when the invoice is paid in time', async () => {
    const { sim } = service();
    const steps = await sim.simulate({ companyId: 'c1', startAt, graph: draft, paidOnDay: 1 });
    expect(steps.at(-1)).toMatchObject({ kind: 'TERMINAL', nodeKey: 'done' });
  });

  it('refuses a draft that would not publish, listing its problems', async () => {
    const { sim } = service();
    const broken = { ...draft, edges: draft.edges.filter((e) => e.when !== false) };
    const attempt = sim.simulate({ companyId: 'c1', startAt, graph: broken });
    await expect(attempt).rejects.toBeInstanceOf(UnprocessableEntityException);
    await attempt.catch((error: UnprocessableEntityException) => {
      expect(error.getResponse()).toMatchObject({ code: 'WORKFLOW_INVALID', details: expect.arrayContaining([expect.objectContaining({ code: 'CONDITION_BRANCHES', nodeKey: 'paid' })]) });
    });
  });

  it('refuses a draft that is not a workflow at all', async () => {
    const { sim } = service();
    await expect(sim.simulate({ companyId: 'c1', graph: 'nope' as unknown as WorkflowGraphDef })).rejects.toBeInstanceOf(UnprocessableEntityException);
  });

  it('says so when there is nothing published to preview', async () => {
    const { sim } = service(null);
    await expect(sim.simulate({ companyId: 'c1' })).rejects.toBeInstanceOf(NotFoundException);
  });
});
