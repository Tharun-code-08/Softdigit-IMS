import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SHOP, answerGet, ok, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import type { Setup } from '@/features/crm/types';
import { choose } from '@/test/choose';
import { CrmSettingsPage } from './CrmSettingsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

let live: Setup;
const open = () => show('/crm/settings', { '/crm/settings': <CrmSettingsPage /> });
const part = (name: string) => screen.findByRole('region', { name });
const save = () => fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));

beforeEach(() => {
  vi.clearAllMocks();
  const { features, pipelines } = setup().document;
  const stages = pipelines[0]!.stages;
  live = setup({ features: { ...features, deals: true }, pipelines: [{ ...pipelines[0]!, stages: [stages[0]!, stages[1]!, { ...stages[1]!, key: 'talks', name: 'Talks', chance: 70 }, ...stages.slice(2)] }] }, ['pipelines', 'lostReasons']);
  signIn({ role: 'OWNER', permissions: [], shops: [SHOP] });
  answerGet(api.get, { '/crm/setup': () => live, '/crm/setup/versions': [{ version: 3, publishedAt: '2026-12-20T05:00:00.000Z', reason: 'Changed in CRM settings', by: 'Priya S' }, { version: 2, publishedAt: '2026-12-10T05:00:00.000Z', reason: 'Test', by: null }] });
  api.patch.mockResolvedValue(ok({ version: 4 }));
});

describe('sales stages in the settings', () => {
  it('adds a stage before the sale is won, moves one and changes its chance', async () => {
    open();
    const panel = await part('Sales stages');
    fireEvent.change(within(panel).getByLabelText('New stage'), { target: { value: 'Showroom visit' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'Add stage' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Move Showroom visit up' }));
    fireEvent.change(within(panel).getByRole('spinbutton', { name: 'Chance of Quoted, in percent' }), { target: { value: '' } });
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Type the chance of "Quoted" as a whole number up to 100');
    fireEvent.change(within(panel).getByRole('spinbutton', { name: 'Chance of Quoted, in percent' }), { target: { value: '45' } });
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    const sent = api.patch.mock.calls[0]![1].changes;
    expect(Object.keys(sent)).toEqual(['pipelines']);
    expect(sent.pipelines[0].stages.map((one: { key: string; chance: number }) => [one.key, one.chance])).toEqual([['new', 10], ['quoted', 45], ['showroom_visit', 50], ['talks', 70], ['won', 100], ['lost', 0]]);
  });

  it('says what stands in the way of switching a stage off, and merges it instead', async () => {
    api.patch.mockRejectedValue(refusal(409, 'STAGE_HAS_DEALS', '2 deals stand in "Quoted". Merge it into another stage instead of switching it off'));
    api.post.mockResolvedValue(ok({ version: 4, moved: 2 }));
    open();
    const panel = await part('Sales stages');
    fireEvent.click(within(panel).getByRole('switch', { name: 'Quoted is on' }));
    // A merge works at once, so nothing else may wait on the page.
    expect(within(panel).getByRole('button', { name: 'Merge Quoted into another stage' })).toBeDisabled();
    save();
    expect(await screen.findByText(/2 deals stand in "Quoted"/)).toBeInTheDocument();
    fireEvent.click(within(panel).getByRole('switch', { name: 'Quoted is on' }));
    // Won means something else, and there is no other stage like it.
    expect(within(panel).queryByRole('button', { name: 'Merge Won into another stage' })).toBeNull();
    fireEvent.click(within(panel).getByRole('button', { name: 'Merge Quoted into another stage' }));
    const dialog = await screen.findByRole('dialog');
    choose(within(dialog).getByRole('combobox', { name: 'Merge into' }), 'Talks');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Merged. 2 deals moved'));
    expect(api.post).toHaveBeenCalledWith('/crm/setup/merge-stage', { version: 3, pipelineKey: 'sales', from: 'quoted', into: 'talks' });
  });

  it('goes back to an earlier version after asking', async () => {
    api.post.mockResolvedValue(ok({ version: 4, moved: 0 }));
    open();
    const panel = await part('Earlier versions');
    fireEvent.click(within(panel).getByRole('button', { name: 'Show' }));
    fireEvent.click(await within(panel).findByRole('button', { name: 'Use version 2 again' }));
    expect(api.post).not.toHaveBeenCalled();
    fireEvent.click(within(panel).getByRole('button', { name: 'Go back to version 2' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/setup/go-back', { version: 3, to: 2 }));
  });

  it('is not there while deals are switched off', async () => {
    live = setup({}, ['pipelines', 'lostReasons', 'sources']);
    open();
    await part('Lead sources');
    for (const name of ['Sales stages', 'Why a sale is lost']) expect(screen.queryByRole('region', { name })).toBeNull();
  });
});

describe('approval rules in the settings', () => {
  it('asks for a limit and a person, and sends the rule', async () => {
    live = setup({ features: { ...setup().document.features, deals: true } }, ['dealRules']);
    answerGet(api.get, { '/crm/setup': () => live, [`/crm/shops/${SHOP.id}/people`]: [{ id: 'u-priya', name: 'Priya S' }, { id: 'u-karthik', name: 'Karthik R' }] });
    open();
    const panel = await part('Which deals need an approval');
    fireEvent.click(within(panel).getByRole('button', { name: 'Add a rule' }));
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Type the limit of approval rule 1');
    fireEvent.change(within(panel).getByRole('spinbutton', { name: 'Limit of approval rule 1' }), { target: { value: '100000' } });
    save();
    expect(await screen.findByRole('alert')).toHaveTextContent('Choose who approves in approval rule 1');
    choose(within(panel).getByRole('combobox', { name: 'First approver of approval rule 1' }), 'Karthik R');
    choose(within(panel).getByRole('combobox', { name: 'Second approver of approval rule 1' }), 'Priya S');
    // Where a deal starts, and where it is lost, nobody is asked.
    expect(within(panel).getAllByRole('checkbox').map((one) => one.closest('label')?.textContent)).toEqual(['Quoted', 'Won']);
    save();
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(api.patch.mock.calls[0]![1].changes).toEqual({ dealRules: [{ by: 'amount', from: 100000, stages: [], approverIds: ['u-karthik', 'u-priya'] }] });
  });
});
