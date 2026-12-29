import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ToastProvider } from '@/components/ui/Toast';
import { draftOf, fieldsOf, marketingApi, paragraphsToText, textToParagraphs, validateFields, type CampaignDetail, type CampaignRow, type DraftFields, type Readiness } from '@/lib/marketing-api';
import { AutomatedEmailsPage, CampaignPage, CampaignsPage, NewCampaignPage } from './MarketingPages';

const ID = '11111111-2222-4333-8444-555555555555';
const READY: Readiness = { sendingEnabled: true, setupProblems: [], canTest: true, canSend: true };
const counts = { queued: 0, sending: 0, sent: 0, delivered: 0, bounced: 0, complained: 0, failed: 0, skipped: 0, total: 0 };

function campaign(over: Partial<CampaignDetail> = {}): CampaignDetail {
  return {
    id: ID,
    name: 'Serial numbers launch',
    subject: 'Serial numbers are here',
    preheader: null,
    segment: 'all',
    status: 'DRAFT',
    content: { heading: 'New in SoftdigitIMS', paragraphs: ['Serial numbers are here.', 'Try them.'], button: { label: 'See what is new', url: 'https://app.softdigitconsulting.com/whats-new' } },
    recipientCount: 0,
    createdByEmail: 'boss@softdigitconsulting.com',
    sentByEmail: null,
    startedAt: null,
    finishedAt: null,
    createdAt: '2026-12-10T08:00:00Z',
    updatedAt: '2026-12-10T08:00:00Z',
    counts,
    opened: 0,
    clicked: 0,
    ...over,
  };
}

function Where() {
  return <output data-testid="where">{useLocation().pathname}</output>;
}

function wrap(ui: React.ReactNode, path = '/', route = '*') {
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } })}>
      <ToastProvider>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={route} element={ui} />
            <Route path="/communications/campaigns/:id" element={<p>campaign page</p>} />
          </Routes>
          <Where />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.spyOn(marketingApi, 'settings').mockResolvedValue(READY);
  vi.spyOn(marketingApi, 'audience').mockResolvedValue({ segment: 'all', count: 42 });
  vi.spyOn(marketingApi, 'preview').mockResolvedValue({ subject: 'Serial numbers are here', html: '<p>hello</p>', text: 'hello' });
});
afterEach(() => vi.restoreAllMocks());

describe('the campaign fields', () => {
  const fields = (over: Partial<DraftFields> = {}): DraftFields => ({ name: 'n', subject: 's', preheader: '', segment: 'all', heading: 'h', body: 'one\n\ntwo', buttonLabel: '', buttonUrl: '', closing: '', ...over });

  it('turns blank-line separated text into paragraphs and back', () => {
    expect(textToParagraphs('one\n\n  two  \n \nthree')).toEqual(['one', 'two', 'three']);
    expect(paragraphsToText(['a', 'b'])).toBe('a\n\nb');
  });

  it('accepts a complete campaign and builds the request from it', () => {
    expect(validateFields(fields())).toEqual([]);
    expect(draftOf(fields({ buttonLabel: ' Go ', buttonUrl: ' https://example.com/x ', closing: ' Team ', preheader: ' hi ' }))).toEqual({
      name: 'n',
      subject: 's',
      preheader: 'hi',
      segment: 'all',
      content: { heading: 'h', paragraphs: ['one', 'two'], button: { label: 'Go', url: 'https://example.com/x' }, closing: 'Team' },
    });
    // No button, no sign-off, no preview text: none of them is sent.
    expect(draftOf(fields())).toEqual({ name: 'n', subject: 's', segment: 'all', content: { heading: 'h', paragraphs: ['one', 'two'] } });
  });

  it('says what to fix before saving', () => {
    const text = (f: DraftFields) => validateFields(f).join(' | ');
    expect(text(fields({ name: ' ', subject: '', heading: '', body: '' }))).toMatch(/name.*subject.*heading.*paragraph/);
    expect(text(fields({ subject: 'one\ntwo' }))).toMatch(/one line/);
    expect(text(fields({ body: Array.from({ length: 9 }, (_, i) => `p${i}`).join('\n\n') }))).toMatch(/at most 8/);
    expect(text(fields({ buttonLabel: 'Go' }))).toMatch(/both its label and its link/);
    expect(text(fields({ buttonLabel: 'Go', buttonUrl: 'http://example.com' }))).toMatch(/https/);
    expect(text(fields({ buttonLabel: 'Go', buttonUrl: 'javascript:alert(1)' }))).toMatch(/https/);
  });

  it('round-trips a saved campaign into the form', () => {
    expect(draftOf(fieldsOf(campaign()))).toMatchObject({ name: 'Serial numbers launch', content: { heading: 'New in SoftdigitIMS', paragraphs: ['Serial numbers are here.', 'Try them.'] } });
  });
});

describe('Campaigns list', () => {
  it('lists campaigns with their state, and says when email is not set up', async () => {
    vi.spyOn(marketingApi, 'settings').mockResolvedValue({ sendingEnabled: false, setupProblems: ['MARKETING_POSTAL_ADDRESS is not set.'], canTest: false, canSend: false });
    const row: CampaignRow = { ...campaign({ status: 'SENDING', recipientCount: 40, startedAt: '2026-12-10T09:00:00Z' }), counts: { ...counts, delivered: 12 } };
    vi.spyOn(marketingApi, 'list').mockResolvedValue([row, { ...campaign({ id: 'b', name: 'Draft one' }), counts }]);
    wrap(<CampaignsPage />);
    expect(await screen.findByText('Serial numbers launch')).toBeTruthy();
    expect(screen.getByText('Sending')).toBeTruthy();
    expect(screen.getByText('Draft')).toBeTruthy();
    expect(await screen.findByText(/not set up yet/)).toBeTruthy();
    expect(screen.getByText(/MARKETING_POSTAL_ADDRESS is not set/)).toBeTruthy();
    expect(screen.getByRole('link', { name: 'New campaign' }).getAttribute('href')).toBe('/communications/campaigns/new');
  });

  it('opens a campaign from a plain cell of its row, as its name link does', async () => {
    vi.spyOn(marketingApi, 'list').mockResolvedValue([{ ...campaign(), counts }]);
    wrap(<CampaignsPage />);
    const href = (await screen.findByRole('link', { name: 'Serial numbers launch' })).getAttribute('href');
    fireEvent.click(screen.getByText('not yet'));
    expect(screen.getByText('campaign page')).toBeTruthy();
    expect(screen.getByTestId('where').textContent).toBe(href);
  });

  it('explains the kill switch when only it is off', async () => {
    vi.spyOn(marketingApi, 'settings').mockResolvedValue({ sendingEnabled: false, setupProblems: [], canTest: true, canSend: false });
    vi.spyOn(marketingApi, 'list').mockResolvedValue([]);
    wrap(<CampaignsPage />);
    expect(await screen.findByText(/switched off/)).toBeTruthy();
    expect(screen.getByText(/No campaigns yet/)).toBeTruthy();
  });
});

describe('Automated emails', () => {
  it('lists them read only', async () => {
    vi.spyOn(marketingApi, 'automated').mockResolvedValue([
      { key: 'welcome', title: 'Welcome', audience: 'All workspaces', when: 'When the workspace starts', kind: 'Billing or account' },
      { key: 'tip1', title: 'Tip: barcodes', audience: 'Trial workspaces', when: 'Day 3 of the trial', kind: 'Product tip' },
    ]);
    wrap(<AutomatedEmailsPage />);
    expect(await screen.findByText('Tip: barcodes')).toBeTruthy();
    expect(screen.getByText('Day 3 of the trial')).toBeTruthy();
    expect(screen.queryByRole('button')).toBeNull();
  });
});

describe('New campaign', () => {
  it('refuses an incomplete form without calling the server, then saves a good one', async () => {
    const create = vi.spyOn(marketingApi, 'create').mockResolvedValue(campaign());
    vi.spyOn(marketingApi, 'list').mockResolvedValue([]);
    wrap(<NewCampaignPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Give the campaign a name/);
    expect(create).not.toHaveBeenCalled();

    fireEvent.change(screen.getByLabelText(/^Name/), { target: { value: 'Launch' } });
    fireEvent.change(screen.getByLabelText(/^Subject/), { target: { value: 'Hello' } });
    fireEvent.change(screen.getByLabelText(/^Heading/), { target: { value: 'Big news' } });
    fireEvent.change(screen.getByLabelText(/^Message/), { target: { value: 'First.\n\nSecond.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save draft' }));
    await waitFor(() => expect(create).toHaveBeenCalledWith({ name: 'Launch', subject: 'Hello', segment: 'all', content: { heading: 'Big news', paragraphs: ['First.', 'Second.'] } }));
    expect(await screen.findByText('campaign page')).toBeTruthy();
  });

  it('shows how many people the chosen segment reaches right now', async () => {
    wrap(<NewCampaignPage />);
    expect(await screen.findByText('42')).toBeTruthy();
  });
});

describe('A draft campaign', () => {
  const open = () => wrap(<CampaignPage />, `/communications/campaigns/${ID}`, '/communications/campaigns/:id');

  it('previews inside a sandboxed frame that cannot run anything', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign());
    open();
    const frame = (await screen.findByTitle('Email preview')) as HTMLIFrameElement;
    expect(frame.getAttribute('sandbox')).toBe('');
    expect(frame.getAttribute('srcdoc')).toBe('<p>hello</p>');
  });

  it('sends a test to the address typed, and only then', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign());
    const test = vi.spyOn(marketingApi, 'test').mockResolvedValue({ to: 'boss@softdigitconsulting.com', messageId: 'm' });
    open();
    const send = await screen.findByRole('button', { name: 'Send test' });
    expect((send as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(screen.getByLabelText(/Send a test to/), { target: { value: 'boss@softdigitconsulting.com' } });
    fireEvent.click(send);
    await waitFor(() => expect(test).toHaveBeenCalledWith(ID, 'boss@softdigitconsulting.com'));
  });

  it('starts only after the number of people is typed, and sends that number with a reason', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign());
    const start = vi.spyOn(marketingApi, 'start').mockResolvedValue({ id: ID, recipientCount: 42, replayed: false });
    open();
    fireEvent.click(await screen.findByRole('button', { name: /Send to everyone it is for/ }));
    // The dialog says how many people (the form behind it says so too).
    await waitFor(() => expect(screen.getAllByText('42', { selector: 'strong' }).length).toBe(2));
    const confirm = screen.getByRole('button', { name: 'Send now' }) as HTMLButtonElement;
    fireEvent.change(screen.getByLabelText(/Why are you sending this/), { target: { value: 'Launch announcement' } });
    expect(confirm.disabled).toBe(true); // the number is not typed yet
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: '41' } });
    expect(confirm.disabled).toBe(true); // the wrong number
    fireEvent.change(screen.getByLabelText(/to confirm/), { target: { value: '42' } });
    expect(confirm.disabled).toBe(false);
    fireEvent.click(confirm);
    await waitFor(() => expect(start).toHaveBeenCalledWith(ID, expect.objectContaining({ confirmCount: 42, reason: 'Launch announcement', requestId: expect.any(String) })));
  });

  it('cannot start while sending is blocked, and says why', async () => {
    vi.spyOn(marketingApi, 'settings').mockResolvedValue({ sendingEnabled: false, setupProblems: [], canTest: true, canSend: false });
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign());
    open();
    const start = (await screen.findByRole('button', { name: /Send to everyone it is for/ })) as HTMLButtonElement;
    await waitFor(() => expect(start.disabled).toBe(true));
    expect(screen.getAllByText(/switched off|blocked/).length).toBeGreaterThan(0);
  });

  it('cancels a draft with a reason', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign());
    const cancel = vi.spyOn(marketingApi, 'cancel').mockResolvedValue(campaign({ status: 'CANCELLED' }));
    open();
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel this campaign' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Wrong audience' } });
    fireEvent.click(screen.getByRole('button', { name: 'Cancel campaign' }));
    await waitFor(() => expect(cancel).toHaveBeenCalledWith(ID, expect.objectContaining({ reason: 'Wrong audience' })));
  });
});

describe('A campaign that has started', () => {
  const open = () => wrap(<CampaignPage />, `/communications/campaigns/${ID}`, '/communications/campaigns/:id');

  it('shows results, cannot be edited, and can be paused with a reason', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(
      campaign({ status: 'SENDING', recipientCount: 40, startedAt: '2026-12-10T09:00:00Z', counts: { ...counts, total: 40, delivered: 20, sent: 5, queued: 15 }, opened: 10, clicked: 4 }),
    );
    const pause = vi.spyOn(marketingApi, 'pause').mockResolvedValue(campaign({ status: 'PAUSED' }));
    open();
    expect(await screen.findByText(/15 still waiting to go out/)).toBeTruthy();
    expect(screen.getByText('50% of delivered (approximate)')).toBeTruthy();
    expect(screen.queryByRole('form', { name: 'Campaign' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send test' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Pause' }));
    fireEvent.change(screen.getByLabelText(/Reason/), { target: { value: 'Typo in the link' } });
    fireEvent.click(screen.getAllByRole('button', { name: 'Pause' }).at(-1)!);
    await waitFor(() => expect(pause).toHaveBeenCalledWith(ID, expect.objectContaining({ reason: 'Typo in the link' })));
  });

  it('offers resume on a paused campaign', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign({ status: 'PAUSED', recipientCount: 40 }));
    open();
    expect(await screen.findByRole('button', { name: 'Resume' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Stop for good' })).toBeTruthy();
  });

  it('offers nothing on a finished campaign', async () => {
    vi.spyOn(marketingApi, 'get').mockResolvedValue(campaign({ status: 'SENT', recipientCount: 40, finishedAt: '2026-12-10T10:00:00Z' }));
    open();
    expect(await screen.findByText(/cannot be edited/)).toBeTruthy();
    for (const name of ['Pause', 'Resume', 'Stop for good', 'Cancel this campaign']) expect(screen.queryByRole('button', { name })).toBeNull();
  });
});
