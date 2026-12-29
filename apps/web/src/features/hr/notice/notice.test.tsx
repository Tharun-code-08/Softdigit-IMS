import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import type { Notice, NoticeDraft, NoticePerson, NoticeState } from '@/hooks/use-hr-notice';
import { useHrDoor, type HrAccess } from '@/lib/hr-door';
import { useAuthStore } from '@/store/authStore';
import { HrLayout } from '../HrLayout';
import { blocksOf, notReady, openPlaces } from './notice-text';
import { PrivacyNoticePage } from './PrivacyNoticePage';

// The real hooks run against a fake API, so these tests see exactly what is sent.
const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), defaults: { headers: { common: {} } } }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/hooks/use-me-config', () => ({ useMeConfigSync: () => {}, useMeConfig: () => undefined }));

const text = { text: '# Why\nTo pay you.', textTamil: null, bankText: 'Only for the salary.', bankTextTamil: null, contactName: 'Asha Rao', contactReach: '+91 90000 00161' };
const first: Notice = { ...text, id: 'n1', version: 1, bankVersion: 1, from: '2026-09-01', publishedBy: 'Asha Rao', publishedAt: '2026-08-28T10:40:00.000Z' };
const current: Notice = { ...first, id: 'n2', version: 2, from: '2026-12-01', publishedAt: '2026-11-26T20:15:00.000Z' };
const coming: Notice = { ...first, id: 'n3', version: 3, from: '2027-01-04' };
const draft: NoticeDraft = { ...text, version: 7 };
const irfan: NoticePerson = { employeeId: 'e1', name: 'Mohammed Irfan', shop: 'Main shop', answer: null, version: 1, at: '2026-09-01', how: 'APP', bank: 'YES' };
const deepa: NoticePerson = { employeeId: 'e2', name: 'Deepa Venkataraman', shop: null, answer: 'NOT_AGREED', version: 2, at: '2026-12-02', how: 'PAPER', bank: 'NO' };

let state: NoticeState;
let available: () => unknown;
let peoplePages: NoticePerson[][];
const ok = (data: unknown, meta: unknown = {}) => ({ data: { success: true, data, meta } });
const refusal = (status: number, error: object) => ({ response: { status, data: { success: false, error } } });

const Address = () => { const { pathname, search } = useLocation(); return <output data-testid="address">{pathname + search}</output>; };
function open(query = '', inLayout = false) {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <MemoryRouter initialEntries={[`/hr/settings/privacy-notice${query}`]}>
        <Address />
        <Routes><Route path="*" element={inLayout ? <HrLayout><PrivacyNoticePage /></HrLayout> : <PrivacyNoticePage />} /></Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return userEvent.setup();
}
const button = (name: string | RegExp) => screen.findByRole('button', { name });
const dialog = async () => within(await screen.findByRole('dialog'));
const peopleAsked = () => api.get.mock.calls.filter(([url]) => url === '/hr-notice/people').map(([, options]) => options.params);
const PEOPLE = '?view=Who+has+read+it';

beforeEach(() => {
  vi.clearAllMocks();
  // Only the clock: waiting still works. It is 23 December 2026 in the company.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-23T06:00:00Z') });
  useAuthStore.setState({ user: { id: 'u1', companyId: 'co-1', shopId: 's1', email: 'a@x.test', name: 'Asha', role: 'OWNER', permissions: ['employee:read', 'employee:write'] } } as never);
  state = { draft: null, current, coming: null, earlier: [first] };
  available = () => ({ available: true });
  peoplePages = [[deepa, irfan]];
  api.get.mockImplementation(async (url: string, options?: { params?: { cursor?: string } }) => {
    if (url === '/hr-notice/available') return ok(available());
    if (url === '/hr-notice') return ok(state);
    if (url === '/hr-notice/people') {
      const page = Number(options?.params?.cursor ?? 0);
      return ok(peoplePages[page], { nextCursor: page + 1 < peoplePages.length ? String(page + 1) : null });
    }
    throw new Error(`unexpected GET ${url}`);
  });
});
afterEach(() => {
  vi.useRealTimers();
  useHrDoor.setState({ access: null });
});

describe('the text', () => {
  it('knows headings and open places', () => {
    expect(blocksOf('# Why\nTo pay you.\nAnd to plan.\n\nNothing else.')).toEqual([
      { heading: true, text: 'Why' }, { heading: false, text: 'To pay you.\nAnd to plan.' }, { heading: false, text: 'Nothing else.' },
    ]);
    expect(openPlaces('Ask [[name]] or [[name]].', null, 'By [[')).toEqual(['name', 'an empty place']);
  });

  it('cannot be published with an open place, and says which one', async () => {
    state.draft = { ...draft, bankText: 'Paid through [[name of the bank]].' };
    open();
    expect(await button('Publish')).toBeDisabled();
    expect(screen.getByText('Fill in: name of the bank.')).toBeInTheDocument();
  });

  it('counts an open place in the contact too', () => {
    expect(notReady({ ...text, contactName: '[[name for complaints]]' })).toEqual({ contactName: 'Fill in: name for complaints.' });
  });

  it('a paper starts with the version in force, not with the coming one', async () => {
    state.coming = coming;
    const user = open(PEOPLE);
    await user.click(await button('Signed on paper: Mohammed Irfan'));
    expect((await dialog()).getByRole('combobox', { name: 'Version on the paper' })).toHaveTextContent('Version 2');
  });

  it('stops asking to empty an account that is empty', async () => {
    peoplePages = [[deepa, { ...deepa, employeeId: 'e3', name: 'Gone', hasAccount: false }]];
    open(PEOPLE);
    await screen.findByText('Gone');
    expect(screen.getAllByText(/Empty the account/)).toHaveLength(1);
  });

  it('saves the draft with the version that was opened', async () => {
    state.draft = draft;
    api.put.mockResolvedValue(ok({ ...draft, version: 8 }));
    const user = open();
    await user.click(await button('Edit draft'));
    fireEvent.change(await screen.findByLabelText('Bank text in English'), { target: { value: 'For nothing else.' } });
    await user.click(await button('Save draft'));
    await waitFor(() => expect(api.put.mock.calls).toEqual([['/hr-notice/draft', { ...text, bankText: 'For nothing else.', version: 7 }]]));
    expect(await button('Edit draft')).toBeInTheDocument();
  });

  it('a first draft starts with the newest version, and is not taken for a change of it', async () => {
    api.put.mockResolvedValue(ok({ ...text, version: 1 }));
    const user = open();
    await user.click(await button('Write a new version'));
    expect(await screen.findByLabelText('English')).toHaveValue(text.text);
    await user.click(await button('Save draft'));
    await waitFor(() => expect(api.put.mock.calls[0][1].version).toBeNull());
  });

  it('keeps what was typed when somebody else saved a draft, and never writes over it', async () => {
    state.draft = draft;
    api.put.mockRejectedValue(refusal(409, { code: 'CHANGED_MEANWHILE', message: 'Ravi has changed the draft in the meantime. Load it again.' }));
    const user = open();
    await user.click(await button('Edit draft'));
    fireEvent.change(await screen.findByLabelText('English'), { target: { value: 'My text' } });
    state = { ...state, draft: { ...draft, text: 'Text of Ravi', version: 8 } };
    await user.click(await button('Save draft'));
    expect(await screen.findByText(/Ravi has changed the draft/)).toBeInTheDocument();
    await waitFor(() => expect(api.get.mock.calls.filter(([url]) => url === '/hr-notice')).toHaveLength(2));
    expect(screen.getByLabelText('English')).toHaveValue('My text');
    await user.click(await button('Save draft'));
    await waitFor(() => expect(api.put).toHaveBeenCalledTimes(2));
    expect(api.put.mock.calls[1][1].version).toBe(7);
  });
});

describe('versions', () => {
  it('shows the day of publishing in the time zone of the company', async () => {
    open();
    const row = within(await screen.findByRole('row', { name: /Version 2/ }));
    // 26 November 20:15 in UTC is the next day in India.
    expect(row.getByText(/27/)).toBeInTheDocument();
  });

  it('opens a version from anywhere on its row', async () => {
    open();
    fireEvent.click(within(await screen.findByRole('row', { name: /Version 2/ })).getByText(/27/));
    expect(await screen.findByRole('dialog', { name: 'Version 2' })).toBeInTheDocument();
  });

  it('publishing says that everybody reads it again, and that the yes for the account stays', async () => {
    state.draft = draft;
    api.post.mockResolvedValue(ok({ ...current, version: 3 }));
    const user = open();
    await user.click(await button('Publish'));
    const box = await dialog();
    expect(box.getByText('Everybody has to read it')).toBeInTheDocument();
    expect(box.getByText('The answers about the bank account stay')).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/hr-notice/publish', { from: '2026-12-23', version: 7 }]]));
  });

  it('a new bank text asks for the yes again, and a refused day stands at its field', async () => {
    state.draft = { ...draft, bankText: 'Another use.' };
    api.post.mockRejectedValue(refusal(400, { code: 'BAD_FIRST_DAY', message: 'Choose a day from today up to one year ahead.', details: { field: 'from' } }));
    const user = open();
    await user.click(await button('Publish'));
    const box = await dialog();
    expect(box.getByText('Everybody is asked about the bank account again')).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Publish' }));
    expect(await box.findByText('Choose a day from today up to one year ahead.')).toBeInTheDocument();
  });

  it('only one can wait, and it can be taken back', async () => {
    state = { ...state, draft, coming };
    api.post.mockResolvedValue(ok(draft));
    const user = open();
    expect(await button('Publish')).toBeDisabled();
    await user.click(await button('Take back version 3'));
    await user.click((await dialog()).getByRole('button', { name: 'Take it back' }));
    await waitFor(() => expect(api.post.mock.calls).toEqual([['/hr-notice/n3/take-back']]));
  });

  it('says when none is in force', async () => {
    state = { draft: null, current: null, coming: null, earlier: [] };
    open();
    expect(await screen.findByText('No notice is in force')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Publish' })).not.toBeInTheDocument();
  });
});

describe('who has read it', () => {
  it('lets the server filter and search, keeps both in the address, and never calls it consent', async () => {
    const user = open(PEOPLE);
    expect(await screen.findByText('Deepa Venkataraman')).toBeInTheDocument();
    expect(screen.getByText('Talk to this person, then mark their days yourself.')).toBeInTheDocument();
    peoplePages = [[irfan]];
    await user.click(screen.getByRole('combobox', { name: 'Answer' }));
    await user.click(await screen.findByRole('option', { name: 'Not read yet' }));
    await waitFor(() => expect(screen.queryByText('Deepa Venkataraman')).not.toBeInTheDocument());
    await user.type(screen.getByRole('searchbox', { name: 'Search people' }), 'irf');
    await waitFor(() => expect(peopleAsked().at(-1)).toEqual({ state: 'NOT_YET', search: 'irf', take: 50, cursor: undefined }));
    expect(screen.getByTestId('address')).toHaveTextContent('show=NOT_YET&search=irf');
    expect(document.body.textContent).not.toMatch(/consent/i);
  });

  it('loads the rest of a long list', async () => {
    peoplePages = [[deepa], [irfan]];
    const user = open(PEOPLE);
    await user.click(await button('Show more people'));
    expect(await screen.findByText('Mohammed Irfan')).toBeInTheDocument();
    expect(screen.getByText('Deepa Venkataraman')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Show more people' })).not.toBeInTheDocument();
  });

  it('records a signature on paper for the version that was signed', async () => {
    api.post.mockRejectedValueOnce(refusal(400, { code: 'SIGNED_TOO_EARLY', message: 'Version 2 was published on 27 November 2026. Choose that day or a later one.', details: { field: 'signedOn' } }));
    api.post.mockResolvedValue(ok({ ...irfan, answer: 'READ' }));
    const user = open(PEOPLE);
    await user.click(await button('Signed on paper: Mohammed Irfan'));
    const box = await dialog();
    await user.click(box.getByRole('checkbox'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText(/Tick the notice/)).toBeInTheDocument();
    expect(api.post).not.toHaveBeenCalled();
    await user.click(box.getByRole('checkbox'));
    await user.click(box.getByRole('button', { name: 'Save' }));
    expect(await box.findByText(/was published on 27 November/)).toBeInTheDocument();
    await user.click(box.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.post).toHaveBeenLastCalledWith('/hr-notice/paper', { employeeId: 'e1', noticeId: 'n2', notice: true, bank: null, signedOn: '2026-12-23' });
  });

  it('is not offered to somebody who works for HR for their own signature', async () => {
    useHrDoor.setState({ access: { applies: true, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: true }, twoStep: null, ownEmployeeId: 'e1' } satisfies HrAccess });
    useAuthStore.setState((now) => ({ user: { ...now.user!, role: 'STAFF' } }) as never);
    open(PEOPLE);
    expect(await button('Signed on paper: Deepa Venkataraman')).toBeInTheDocument();
    expect(screen.getByText('Mohammed Irfan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Signed on paper: Mohammed Irfan' })).not.toBeInTheDocument();
  });
});

describe('where it shows', () => {
  const menu = () => screen.findByRole('navigation', { name: 'HR' });

  it.each<[string, () => unknown]>([
    ['switched off', () => ({ available: false })],
    ['not on the server yet', () => { throw refusal(404, { message: 'Cannot GET /hr-notice/available' }); }],
  ])('%s: not in the menu, and the page says so without asking for anything else', async (_what, answer) => {
    available = answer;
    open('', true);
    expect(await screen.findByText('The privacy notice is not switched on')).toBeInTheDocument();
    expect(within(await menu()).queryByRole('link', { name: 'Privacy notice' })).not.toBeInTheDocument();
    expect(api.get.mock.calls.some(([url]) => url === '/hr-notice')).toBe(false);
  });

  it('switched on: in the menu', async () => {
    open('', true);
    expect(await within(await menu()).findByRole('link', { name: 'Privacy notice' })).toBeInTheDocument();
  });

  it('somebody who may only look sees the versions and the answers, and no button that changes them', async () => {
    useHrDoor.setState({ access: { applies: false, state: 'OPEN', codeUntil: null, lockMinutes: 30, can: { changePeople: false }, twoStep: null } satisfies HrAccess });
    state = { ...state, draft, coming };
    const user = open();
    expect(await screen.findByText(/Only the Owner and HR can change/)).toBeInTheDocument();
    for (const name of ['Edit draft', 'Publish', 'Take back version 3']) expect(screen.queryByRole('button', { name })).not.toBeInTheDocument();
    await user.click(await button('Who has read it'));
    expect(await screen.findByText('Mohammed Irfan')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Signed on paper/ })).not.toBeInTheDocument();
  });
});
