import { beforeEach, describe, expect, it, vi } from 'vitest';

const client = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn() }));
vi.mock('./client', () => ({ api: client }));

import { getPublishedWorkflow, listWorkflowVersions, simulate } from './workflow-engine';

beforeEach(() => vi.clearAllMocks());

describe('workflow-engine API client', () => {
  it('returns null for a null result, not the envelope around it', async () => {
    // A company with no plan of its own: the Workflow tab used to crash reading `.versions` off the envelope.
    client.get.mockResolvedValue({ data: { success: true, data: null, meta: { requestId: 'r' } } });
    await expect(listWorkflowVersions('invoice-dunning')).resolves.toBeNull();
    await expect(getPublishedWorkflow('invoice-dunning')).resolves.toBeNull();
  });

  it('returns the data inside the envelope', async () => {
    client.get.mockResolvedValue({ data: { success: true, data: { versions: [] }, meta: {} } });
    await expect(listWorkflowVersions('invoice-dunning')).resolves.toEqual({ versions: [] });
  });

  it('passes a body through that has no envelope', async () => {
    client.get.mockResolvedValue({ data: [{ version: 1 }] });
    await expect(listWorkflowVersions('invoice-dunning')).resolves.toEqual([{ version: 1 }]);
  });

  it('sends a draft to the simulator', async () => {
    client.post.mockResolvedValue({ data: { success: true, data: [] } });
    const graph = { key: 'invoice-dunning', name: 'Draft', nodes: [], edges: [] };
    await simulate({ graph, paidOnDay: 3 });
    expect(client.post).toHaveBeenCalledWith('/workflow-engine/simulate', { graph, paidOnDay: 3 });
  });
});
