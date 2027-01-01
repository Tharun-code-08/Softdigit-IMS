import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { answerGet, ok, setup, show, signIn } from '@/features/crm/test-kit';
import { choose } from '@/test/choose';
import type { Automation, AutomationRun } from '../types';
import { AutomationsCard, FailedRuns } from './AutomationsCard';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const automation: Automation = { key: 'hello', name: 'Say hello', active: true, activeSince: null, trigger: { type: 'lead_created', to: '' }, when: [], steps: [{ kind: 'do', action: 'label', label: 'new' }] };
const failed: AutomationRun = {
  id: 'r1', automationKey: 'hello', name: 'Say hello', state: 'FAILED', reason: 'It may or may not have gone', leadId: 'l1', leadName: 'Meena S', createdAt: '2026-12-30T05:00:00.000Z', resumeAt: null, waitingFor: null,
  steps: [{ what: 'message', state: 'UNSURE', note: null, error: 'WhatsApp did not answer', at: '2026-12-30T05:00:00.000Z' }],
};
const live = setup({ automations: [automation] });
const open = (mayWrite = true) => show('/lead', { '/lead': <AutomationsCard leadId="l1" setup={live} mayWrite={mayWrite} /> });

beforeEach(() => {
  vi.clearAllMocks();
  signIn({ role: 'OWNER', permissions: ['crm_config:write'] });
  answerGet(api.get, { '/crm/leads/l1/automation-runs': [failed] });
});

describe('automations on a lead', () => {
  it('asks a person what happened to a message nobody knows about', async () => {
    api.post.mockResolvedValue(ok(failed));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'It was sent: go on' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/automation-runs/r1/retry', { sent: true }));
    expect(screen.getByText('WhatsApp did not answer')).toBeInTheDocument();
  });

  it('lists what failed on any lead, with the way to it', async () => {
    answerGet(api.get, { '/crm/automation-runs': [failed] });
    show('/day', { '/day': <FailedRuns mayWrite /> });
    expect(await screen.findByRole('link', { name: 'Meena S' })).toHaveAttribute('href', '/crm/leads/l1');
    expect(api.get).toHaveBeenCalledWith('/crm/automation-runs', { params: { state: 'FAILED' } });
    expect(screen.getByRole('button', { name: 'It did not go: send again' })).toBeInTheDocument();
  });

  it('shows no buttons to somebody who may only read', async () => {
    signIn({ permissions: ['crm_lead:read'] });
    open(false);
    await screen.findByText('Say hello');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  it('puts a lead into a series, and not into one it is in already', async () => {
    signIn({ permissions: ['crm_lead:read', 'crm_lead:write'] });
    const series = (key: string, name: string): Automation => ({ ...automation, key, name, trigger: { type: 'by_hand', to: '' } });
    const withSeries = setup({ automations: [automation, series('gentle', 'Gentle reminder'), series('again', 'Once again')], features: { ...setup().document.features, series: true } });
    answerGet(api.get, { '/crm/leads/l1/automation-runs': [{ ...failed, automationKey: 'again', name: 'Once again', state: 'WAITING', steps: [] }] });
    api.post.mockResolvedValue(ok(failed));
    show('/lead', { '/lead': <AutomationsCard leadId="l1" setup={withSeries} mayWrite /> });
    await screen.findByText('Once again');
    choose(screen.getByRole('combobox', { name: 'Series' }), 'Gentle reminder');
    fireEvent.click(screen.getByRole('button', { name: 'Start' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/leads/l1/series', { key: 'gentle' }));
  });

  it('shows what an automation would do without doing it', async () => {
    api.post.mockResolvedValue(ok({ starts: true, because: [], steps: ['Would add the label new'] }));
    open();
    await screen.findByText('WhatsApp did not answer');
    choose(screen.getByRole('combobox', { name: 'Try an automation on this lead' }), 'Say hello');
    expect(await screen.findByText('Would add the label new')).toBeInTheDocument();
    expect(api.post).toHaveBeenCalledWith('/crm/automations/test', { leadId: 'l1', automation });
  });
});
