import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { WorkflowGraphDef } from '@/api/workflow-engine';
import { WorkflowDesigner } from './WorkflowDesigner';
import { saveDraft } from './workflow-graph';

const api = vi.hoisted(() => ({
  validateWorkflow: vi.fn(),
  publishWorkflow: vi.fn(),
  simulate: vi.fn(),
}));
vi.mock('@/api/workflow-engine', () => api);
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

// jsdom has no layout engine; xyflow needs these to mount.
beforeAll(() => {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  class DOMMatrixReadOnlyStub {
    m22 = 1;
  }
  globalThis.ResizeObserver ??= ResizeObserverStub as unknown as typeof ResizeObserver;
  globalThis.DOMMatrixReadOnly ??= DOMMatrixReadOnlyStub as unknown as typeof DOMMatrixReadOnly;
});

const live = (): WorkflowGraphDef => ({
  key: 'invoice-dunning',
  name: 'Reminders',
  nodes: [
    { key: 'entry', kind: 'ENTRY', label: 'Invoice issued' },
    { key: 'remind', kind: 'ACTION', label: 'First reminder', action: { type: 'notify.customer', channel: 'AUTO', tone: 'friendly' } },
    { key: 'wait', kind: 'WAIT', waitHours: 72 },
    { key: 'paid', kind: 'CONDITION', condition: { type: 'invoice.paid' } },
    { key: 'done', kind: 'TERMINAL', label: 'Closed: paid', terminalReason: 'paid' },
    { key: 'stuck', kind: 'TERMINAL', label: 'Closed: unpaid', terminalReason: 'unresolved' },
  ],
  edges: [
    { from: 'entry', to: 'remind' },
    { from: 'remind', to: 'wait' },
    { from: 'wait', to: 'paid' },
    { from: 'paid', to: 'done', when: true },
    { from: 'paid', to: 'stuck', when: false },
  ],
});

const storageKey = 'retail-ims-workflow-draft:c1:invoice-dunning';
const onPublished = vi.fn();
const designer = (def = live()) => render(<WorkflowDesigner live={def} liveVersion={4} nextVersion={5} storageKey={storageKey} onPublished={onPublished} />);

const panel = () => screen.getByRole('complementary', { name: 'Step settings' });
const footer = () => screen.getByRole('button', { name: 'Preview' }).closest('div.rounded-md') as HTMLElement;
/** Pick a step from the "step by step" list. */
const steps = () => within(panel()).getByRole('list', { name: 'Your plan, step by step' });
const openStep = (text: string) => fireEvent.click(within(steps()).getByText(text, { exact: false }).closest('button')!);
const stepList = () => within(steps()).getAllByRole('listitem').map((li) => li.textContent ?? '');

beforeEach(() => {
  window.localStorage.clear();
  vi.clearAllMocks();
});
afterEach(() => vi.useRealTimers());

describe('WorkflowDesigner', () => {
  it('shows the live plan step by step, with nothing to publish yet', () => {
    designer();
    expect(stepList()[1]).toContain('First reminder');
    expect(stepList()[3]).toContain('Has the invoice been paid?');
    expect(stepList()[3]).toContain('Yes: Closed: paid · No: Closed: unpaid');
    expect(within(footer()).getByText('This is the plan that is live now')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
  });

  it('changes a step in plain words and marks the plan as changed', () => {
    designer();
    openStep('Wait 3 days');
    fireEvent.change(within(panel()).getByLabelText('How long to wait'), { target: { value: '5' } });
    expect(within(panel()).getByPlaceholderText('Wait 5 days')).toBeInTheDocument();
    expect(within(footer()).getByText('Unpublished changes')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  });

  it('adds a step right after the chosen one, keeping the chain joined', () => {
    designer();
    openStep('First reminder');
    fireEvent.click(within(panel()).getByRole('button', { name: /Wait/ }));
    // The new step opens straight away, leading on to where the reminder led.
    expect(within(panel()).getByLabelText('Then go to')).toHaveDisplayValue('Wait: Wait 3 days');
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close step settings' }));
    expect(stepList().slice(1, 4).map((s) => s.replace(/^\d+\./, ''))).toEqual(['Send a message First reminder', 'Wait Wait 3 days', 'Wait Wait 3 days']);
  });

  it('flags what needs fixing and will not publish until it is fixed', async () => {
    designer();
    openStep('Has the invoice been paid?');
    fireEvent.change(within(panel()).getByLabelText('If no, go to'), { target: { value: '' } });
    expect(within(panel()).getByText('Choose where to go if the answer is no.')).toBeInTheDocument();
    // "Closed: unpaid" is now cut off as well.
    expect(within(footer()).getByText('2 things to fix before you can publish')).toBeInTheDocument();
    fireEvent.click(within(panel()).getByRole('button', { name: 'Close step settings' }));
    expect(within(panel()).getByText(/Nothing leads to this step/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(api.validateWorkflow).not.toHaveBeenCalled();
    // Pointing it somewhere fixes it.
    openStep('Has the invoice been paid?');
    fireEvent.change(within(panel()).getByLabelText('If no, go to'), { target: { value: 'stuck' } });
    expect(within(footer()).queryByText(/to fix/)).not.toBeInTheDocument();
  });

  it('removes a step, joins its neighbours, and can undo it', () => {
    designer();
    openStep('Wait 3 days');
    fireEvent.click(within(panel()).getByRole('button', { name: /Remove this step/ }));
    expect(stepList().some((s) => s.includes('Wait 3 days'))).toBe(false);
    expect(within(footer()).queryByText(/to fix/)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Undo/ }));
    expect(stepList().some((s) => s.includes('Wait 3 days'))).toBe(true);
  });

  it('checks with the server, asks before publishing, then publishes', async () => {
    api.validateWorkflow.mockResolvedValue({ valid: true, errors: [], compiled: null });
    api.publishWorkflow.mockResolvedValue({ graphId: 'g', version: 5, workflow: {} });
    designer();
    openStep('Wait 3 days');
    fireEvent.change(within(panel()).getByLabelText('How long to wait'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    const dialog = await screen.findByRole('alertdialog');
    expect(within(dialog).getByText(/saved as version 5/)).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalled());
    const sent = api.publishWorkflow.mock.calls[0][1] as WorkflowGraphDef;
    expect(sent.nodes.find((n) => n.key === 'wait')?.waitHours).toBe(48);
    // The draft is cleared on the designer's 400 ms save timer, which can land after publishing under load.
    await waitFor(() => expect(window.localStorage.getItem(storageKey)).toBeNull(), { timeout: 3000 });
  });

  it('shows the server problems on the steps, by name', async () => {
    api.validateWorkflow.mockResolvedValue({ valid: false, errors: [{ code: 'X', nodeKey: 'remind', message: 'Node "remind" is not allowed here' }], compiled: null });
    designer();
    openStep('Wait 3 days');
    fireEvent.change(within(panel()).getByLabelText('How long to wait'), { target: { value: '2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    expect(await within(panel()).findByText(/Node "First reminder" is not allowed here/)).toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  it('previews the draft without publishing it', async () => {
    api.simulate.mockResolvedValue([
      { day: 0, at: '', kind: 'ACTION', nodeKey: 'remind', detail: '' },
      { day: 3, at: '', kind: 'TERMINAL', nodeKey: 'stuck', detail: '' },
    ]);
    designer();
    fireEvent.click(screen.getByRole('button', { name: 'Preview' }));
    fireEvent.change(screen.getByLabelText('What if the customer…'), { target: { value: 'pays' } });
    fireEvent.click(screen.getByRole('button', { name: 'Show me' }));
    expect(await screen.findByText('Day 3')).toBeInTheDocument();
    expect(api.simulate).toHaveBeenCalledWith(expect.objectContaining({ paidOnDay: 5, graph: expect.objectContaining({ key: 'invoice-dunning' }) }));
    expect(api.publishWorkflow).not.toHaveBeenCalled();
  });

  it('keeps an unpublished draft in the browser and offers to discard it', () => {
    const changed = live();
    changed.nodes = changed.nodes.map((n) => (n.key === 'wait' ? { ...n, waitHours: 24 } : n));
    saveDraft(storageKey, { baseVersion: 4, def: changed, positions: {}, savedAt: '2026-11-01T10:00:00Z' });
    designer();
    expect(screen.getByText(/We kept the changes you hadn't published yet/)).toBeInTheDocument();
    expect(stepList().some((s) => s.includes('Wait 1 day'))).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Discard them' }));
    expect(stepList().some((s) => s.includes('Wait 3 days'))).toBe(true);
    expect(within(footer()).getByText('This is the plan that is live now')).toBeInTheDocument();
  });

  it('saves the draft as you go', async () => {
    vi.useFakeTimers();
    designer();
    openStep('Wait 3 days');
    fireEvent.change(within(panel()).getByLabelText('How long to wait'), { target: { value: '6' } });
    await act(async () => void vi.advanceTimersByTime(500));
    expect(JSON.parse(window.localStorage.getItem(storageKey) ?? '{}').def.nodes.find((n: { key: string }) => n.key === 'wait').waitHours).toBe(144);
  });
});
