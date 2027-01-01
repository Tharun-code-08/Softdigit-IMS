import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { useNavigate } from 'react-router-dom';
import { ME, OTHER_SHOP, SALES_RIGHTS, SHOP, answerGet, lead, ok, page, refusal, setup, show, signIn } from '@/features/crm/test-kit';
import { useAuthStore } from '@/store/authStore';
import { choose } from '@/test/choose';
import { LeadsPage } from './LeadsPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), message: vi.fn() }));
vi.mock('sonner', () => ({ toast }));

const free = lead({ id: 'l-farhan', name: 'Farhan Ali', need: 'Study table', owner: null, statusKey: 'new', statusKind: 'NEW' });
const nobody = { valid: true, leads: [], colleague: false, knownElsewhere: false };
let check: unknown;
const answers = () => ({
  '/crm/setup': setup(),
  '/crm/leads': page([lead(), free], 60),
  '/crm/leads/summary': { open: 60, today: 7, overdue: 3, qualified: 24, newThisWeek: 18 },
  '/crm/leads/board': [{ key: 'new', name: 'New', kind: 'NEW', active: true, total: 70, items: [free] }],
  '/crm/leads/check': () => check,
  [`/crm/shops/${SHOP.id}/people`]: [{ id: ME, name: 'Priya S' }, { id: 'u-arun', name: 'Arun M' }],
  [`/crm/shops/${OTHER_SHOP.id}/people`]: [],
});
const open = (path = '/crm/leads') => show(path, { '/crm/leads': <LeadsPage />, '/crm/leads/new': <LeadsPage adding /> });
const Go = () => { const go = useNavigate(); return <><button onClick={() => go('/crm/leads/new')}>To new</button><button onClick={() => go(-1)}>Back</button></>; };
const address = () => screen.getByTestId('address').textContent;
const asked = (url: string) => api.get.mock.calls.filter(([at]) => at === url).map(([, options]) => options?.params);

beforeEach(() => {
  vi.clearAllMocks();
  check = nobody;
  signIn();
  answerGet(api.get, answers());
});

describe('the lead list', () => {
  it('sorts and narrows by a range, and does not offer a hidden field', async () => {
    answerGet(api.get, { ...answers(), '/crm/setup': { ...setup(), hiddenFields: ['budget'] } });
    open('/crm/leads?by=created&min=2026-12-01&sort=needed_by&order=asc');
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    expect(asked('/crm/leads')[0]).toMatchObject({ by: 'created', min: '2026-12-01', sort: 'needed_by', order: 'asc' });
    const to = screen.getByLabelText('To');
    fireEvent.change(to, { target: { value: '2026-12-31' } });
    fireEvent.blur(to);
    await waitFor(() => expect(address()).toContain('max=2026-12-31'));
    fireEvent.keyDown(screen.getByRole('combobox', { name: 'Range of' }), { key: 'Enter' });
    expect(screen.getByRole('option', { name: 'Added on' })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: 'Budget' })).not.toBeInTheDocument();
  });

  it('asks for what the address says, and puts each filter into the address', async () => {
    open('/crm/leads?quick=today&status=contacted&page=2');
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    expect(asked('/crm/leads')[0]).toEqual({ view: 'today', status: 'contacted', page: 2, limit: 25 });

    fireEvent.click(screen.getByRole('button', { name: 'Overdue' }));
    // Another filter starts at the first page again.
    expect(address()).toBe('/crm/leads?quick=overdue&status=contacted');
    choose(screen.getByRole('combobox', { name: 'Source' }), 'Phone call');
    await waitFor(() => expect(asked('/crm/leads').at(-1)).toEqual({ view: 'overdue', status: 'contacted', source: 'phone_call', page: 1, limit: 25 }));
    choose(screen.getByRole('combobox', { name: 'Status' }), 'Also closed and converted');
    await waitFor(() => expect(asked('/crm/leads').at(-1)).toMatchObject({ closed: 'true' }));
    expect(asked('/crm/leads').at(-1)).not.toHaveProperty('status');
  });

  it('opens the leads a notification links to', async () => {
    open('/crm/leads?view=mine');
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    expect(asked('/crm/leads')[0]).toMatchObject({ view: 'mine' });
    expect(screen.getByRole('button', { name: 'My leads' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('searches when the typing stops', async () => {
    open();
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    fireEvent.change(screen.getByRole('searchbox', { name: 'Search leads' }), { target: { value: 'chair' } });
    await waitFor(() => expect(asked('/crm/leads').at(-1)).toMatchObject({ q: 'chair' }));
    expect(address()).toBe('/crm/leads?q=chair');
  });

  it('shows the board without asking for the list, and says when a column has more', async () => {
    open('/crm/leads?view=board&quick=mine');
    const column = await screen.findByRole('region', { name: 'New, 70' });
    expect(within(column).getByRole('link', { name: /Farhan Ali/ })).toHaveAttribute('href', '/crm/leads/l-farhan');
    expect(column).toHaveTextContent('The newest 1 are shown');
    expect(asked('/crm/leads/board')).toEqual([{ view: 'mine' }]);
    expect(asked('/crm/leads')).toEqual([]);
    fireEvent.click(screen.getByRole('button', { name: 'List' }));
    expect(address()).toBe('/crm/leads?quick=mine');
  });

  it('gives a free lead to the person who takes it, and says when a colleague was first', async () => {
    api.post.mockResolvedValueOnce(ok({ id: free.id, givenAway: true })).mockRejectedValueOnce(refusal(409, 'ALREADY_TAKEN', 'A colleague took this lead just now'));
    open();
    const take = await screen.findByRole('button', { name: 'Take it: Farhan Ali' });
    expect(screen.getAllByRole('button', { name: /^Take it/ })).toHaveLength(1);
    fireEvent.click(take);
    await waitFor(() => expect(toast.message).toHaveBeenCalled());
    expect(api.post).toHaveBeenCalledWith(`/crm/leads/${free.id}/owner`, { ownerId: ME });
    const before = asked('/crm/leads').length;
    await waitFor(() => expect(screen.getByRole('button', { name: 'Take it: Farhan Ali' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Take it: Farhan Ali' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('A colleague took this lead just now'));
    // The list is old then, so it is read again.
    await waitFor(() => expect(asked('/crm/leads').length).toBeGreaterThan(before));
  });

  it('does not offer to take a lead of the company list, which has no shop yet', async () => {
    answerGet(api.get, { ...answers(), '/crm/leads': page([{ ...free, shop: null }]) });
    open();
    await screen.findByRole('link', { name: 'Farhan Ali' });
    expect(screen.queryByRole('button', { name: /^Take it/ })).toBeNull();
  });

  it('shows import, export and the owners only to those who may use them', async () => {
    const { unmount } = open();
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    for (const name of ['Import', 'Export CSV']) expect(screen.queryByText(name)).toBeNull();
    expect(screen.queryByRole('combobox', { name: 'Owner' })).toBeNull();
    unmount();
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage', 'crm_lead:import', 'crm_lead:export'], shops: [SHOP, OTHER_SHOP] });
    open();
    expect(await screen.findByRole('link', { name: 'Import' })).toHaveAttribute('href', '/crm/import');
    expect(screen.getByRole('button', { name: 'Export CSV' })).toBeInTheDocument();
    expect(screen.getByRole('combobox', { name: 'Shop' })).toBeInTheDocument();
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    choose(screen.getByRole('combobox', { name: 'Owner' }), 'Arun M');
    expect(address()).toBe('/crm/leads?owner=u-arun');
  });

  it('says when no lead fits, and when there is none at all', async () => {
    answerGet(api.get, { ...answers(), '/crm/leads': page([]) });
    open('/crm/leads?quick=overdue');
    expect(await screen.findByText('No lead fits these filters')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Show all leads' }));
    expect(await screen.findByText('No open leads yet')).toBeInTheDocument();
  });

  it('keeps filters under a name with the account, and takes the view back when that fails', async () => {
    signIn({ config: { preferences: { crm: { hiddenColumns: ['x'], savedViews: [{ name: 'Old', filters: { quick: 'mine' } }] } } } });
    api.put.mockResolvedValueOnce(ok({})).mockRejectedValueOnce(refusal(500, 'X', 'No'));
    open('/crm/leads?quick=overdue&source=walk_in');
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    fireEvent.click(screen.getByRole('button', { name: 'Saved views' }));
    fireEvent.change(screen.getByLabelText('Keep the filters of now as'), { target: { value: 'Late walk-ins' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save view' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('View saved'));
    const views = [{ name: 'Old', filters: { quick: 'mine' } }, { name: 'Late walk-ins', filters: { quick: 'overdue', source: 'walk_in' } }];
    expect(api.put).toHaveBeenCalledWith('/me/preferences/crm', { hiddenColumns: ['x'], savedViews: views });

    fireEvent.click(screen.getByRole('button', { name: 'Saved views' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Remove the view Old' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(useAuthStore.getState().meConfig?.data.preferences.crm.savedViews).toEqual(views);
    fireEvent.click(screen.getByRole('button', { name: 'Old' }));
    expect(address()).toBe('/crm/leads?quick=mine');
  });
});

describe('many leads at once', () => {
  const tick = (name: string) => fireEvent.click(screen.getByRole('checkbox', { name }));
  const bar = () => screen.getByRole('region', { name: 'Ticked leads' });
  const manager = { permissions: [...SALES_RIGHTS, 'crm_lead:manage'] };

  it('gives the ticked ones to somebody, and shows which were not changed and why', async () => {
    signIn(manager);
    api.post.mockResolvedValue(ok({ done: 1, skipped: [{ id: free.id, name: 'Farhan Ali', reason: 'A colleague took this lead just now' }] }));
    open();
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    expect(screen.queryByRole('region', { name: 'Ticked leads' })).toBeNull();
    tick('Choose all leads of this page');
    expect(bar()).toHaveTextContent('2 chosen');
    choose(within(bar()).getByRole('combobox', { name: 'Give to' }), 'Arun M');
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('1 lead given to Arun M'));
    expect(api.post).toHaveBeenCalledWith('/crm/leads/batch', { ids: ['l-ravi', free.id], action: 'give', ownerId: 'u-arun' });
    const left = await screen.findByRole('dialog', { name: '1 lead not changed' });
    expect(left).toHaveTextContent('A colleague took this lead just now');
    expect(left).toHaveTextContent('Farhan Ali');
    fireEvent.click(within(left).getByRole('button', { name: 'OK' }));
    // What was refused stays ticked.
    expect(bar()).toHaveTextContent('1 chosen');
  });

  it('chooses all that fit the filters, page by page', async () => {
    const many = Array.from({ length: 130 }, (_, at) => lead({ id: `l-${at}`, name: `Lead ${at}` }));
    answerGet(api.get, { ...answers(), '/crm/leads': ({ page: at, limit }: { page: number; limit: number }) => ({ ...page(many.slice((at - 1) * limit, at * limit), 130), page: at, limit }) });
    open('/crm/leads?quick=mine');
    await screen.findByRole('link', { name: 'Lead 0' });
    tick('Choose Lead 0');
    fireEvent.click(within(bar()).getByRole('button', { name: 'Choose all 130' }));
    await waitFor(() => expect(bar()).toHaveTextContent('130 chosen'));
    expect(asked('/crm/leads').slice(-2)).toEqual([{ view: 'mine', page: 1, limit: 100 }, { view: 'mine', page: 2, limit: 100 }]);
    // Another filter is another list.
    fireEvent.click(screen.getByRole('button', { name: 'Overdue' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Ticked leads' })).toBeNull());
  });

  it('asks why before it closes them, and lets a salesperson neither delete nor give to others', async () => {
    api.post.mockResolvedValue(ok({ done: 1, skipped: [] }));
    open();
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    tick('Choose Ravi Kumar');
    expect(within(bar()).queryByRole('button', { name: 'Delete' })).toBeNull();
    fireEvent.click(within(bar()).getByRole('button', { name: 'Status' }));
    const dialog = screen.getByRole('dialog', { name: 'Change the status of 1 lead' });
    expect(within(dialog).queryByRole('button', { name: 'Converted' })).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Lost' }));
    expect(within(dialog).getByRole('button', { name: 'Close lead' })).toBeDisabled();
    fireEvent.change(within(dialog).getByLabelText('Why?'), { target: { value: 'Moved away' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close lead' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/leads/batch', { ids: ['l-ravi'], action: 'status', statusKey: 'lost', reason: 'Moved away' }));
    await waitFor(() => expect(screen.queryByRole('region', { name: 'Ticked leads' })).toBeNull());
  });

  it('labels and deletes them', async () => {
    signIn(manager);
    api.post.mockResolvedValue(ok({ done: 1, skipped: [] }));
    open();
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    tick('Choose Ravi Kumar');
    fireEvent.click(within(bar()).getByRole('button', { name: 'Label' }));
    fireEvent.change(within(screen.getByRole('dialog')).getByLabelText('Label'), { target: { value: ' Fair ' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Add label' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/crm/leads/batch', { ids: ['l-ravi'], action: 'label', label: 'Fair' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    tick('Choose Ravi Kumar');
    fireEvent.click(within(bar()).getByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete 1 lead?' });
    fireEvent.click(within(dialog).getByRole('checkbox'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/crm/leads/batch', { ids: ['l-ravi'], action: 'delete', withDeals: true }));
  });
});

describe('the board', () => {
  const columns = [{ key: 'new', name: 'New', kind: 'NEW', active: true, total: 1, items: [free] }, { key: 'contacted', name: 'Contacted', kind: 'WORKING', active: true, total: 0, items: [] }];
  it('changes the status by dragging a card, and asks why when its choice closes the lead', async () => {
    answerGet(api.get, { ...answers(), '/crm/leads/board': columns });
    api.post.mockResolvedValue(ok({ ...lead(), timeline: [] }));
    open('/crm/leads?view=board');
    const card = (await screen.findByRole('link', { name: /Farhan Ali/ })).closest('li')!;
    const data: Record<string, string> = {};
    const dataTransfer = { setData: (type: string, value: string) => { data[type] = value; }, getData: (type: string) => data[type] ?? '' };
    fireEvent.dragStart(card, { dataTransfer });
    fireEvent.drop(screen.getByRole('region', { name: 'Contacted, 0' }), { dataTransfer });
    await waitFor(() => expect(api.post).toHaveBeenCalledWith(`/crm/leads/${free.id}/status`, { statusKey: 'contacted' }));
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Status of Farhan Ali' })).toBeEnabled());
    choose(screen.getByRole('combobox', { name: 'Status of Farhan Ali' }), 'Lost');
    const dialog = screen.getByRole('dialog', { name: 'Close the lead of Farhan Ali' });
    fireEvent.change(within(dialog).getByLabelText('Why?'), { target: { value: 'Too far' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close lead' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith(`/crm/leads/${free.id}/status`, { statusKey: 'lost', reason: 'Too far' }));
  });
});

describe('the Bin', () => {
  const gone = { id: 'l-gone', name: 'Gone Girl', text: 'A lamp', shop: SHOP, deletedAt: '2026-12-20T04:00:00.000Z', deletedBy: 'Arun M', goneOn: '2027-01-19T04:00:00.000Z' };
  it('shows a manager what was deleted, and restores it', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'] });
    answerGet(api.get, { ...answers(), '/crm/bin': page([gone]) });
    api.post.mockResolvedValue(ok({ done: 1, skipped: [] }));
    open('/crm/leads?view=bin');
    fireEvent.click(await screen.findByRole('button', { name: 'Restore Gone Girl' }));
    expect(asked('/crm/bin')[0]).toEqual({ of: 'leads', page: 1, limit: 25 });
    expect(asked('/crm/leads')).toEqual([]);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/leads/batch', { ids: ['l-gone'], action: 'restore' }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith('Gone Girl is back'));
    // Or the ticked ones together; what cannot come back says why.
    api.post.mockResolvedValue(ok({ done: 0, skipped: [{ id: gone.id, name: null, reason: 'This is not in the Bin' }] }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose all leads of this page' }));
    fireEvent.click(screen.getByRole('button', { name: 'Restore them' }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith('1 record not restored: This is not in the Bin'));
  });

  it('is not there for a salesperson', async () => {
    open('/crm/leads?view=bin');
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    expect(screen.queryByRole('link', { name: 'Bin' })).toBeNull();
  });
});

describe('adding a lead', () => {
  const phone = () => screen.getByLabelText('Phone number');
  const type = (field: HTMLElement, value: string) => fireEvent.change(field, { target: { value } });
  const form = () => screen.getByRole('dialog', { name: 'Add lead' });

  it('starts with nothing agreed, and sends only what was ticked', async () => {
    api.post.mockResolvedValue(ok({ id: 'l-new', givenAway: true }));
    open('/crm/leads/new');
    await within(form()).findByRole('button', { name: 'Walk-in' });
    const boxes = within(form()).getAllByRole('checkbox');
    expect(boxes).toHaveLength(3);
    for (const box of boxes) expect(box).not.toBeChecked();
    // A source that is off, and the one the import uses, are not offered.
    expect(within(form()).queryByRole('button', { name: /Old fair|Excel import/ })).toBeNull();

    type(phone(), '90000 54321');
    type(within(form()).getByLabelText('Name'), 'Asha Menon');
    type(within(form()).getByLabelText('What do they need?'), 'Bookshelf');
    fireEvent.click(within(form()).getByRole('button', { name: 'Phone call' }));
    fireEvent.click(within(form()).getByRole('checkbox', { name: 'Calls about this enquiry' }));
    fireEvent.click(within(form()).getByRole('button', { name: 'Not now' }));
    fireEvent.click(within(form()).getByRole('button', { name: 'Save lead' }));
    await waitFor(() => expect(api.post).toHaveBeenCalled());
    const [url, body] = api.post.mock.calls[0];
    expect(url).toBe('/crm/leads');
    expect(JSON.parse(JSON.stringify(body))).toEqual({ name: 'Asha Menon', phone: '90000 54321', need: 'Bookshelf', sourceKey: 'phone_call', shopId: SHOP.id, owner: 'me', agreed: [{ channel: 'PHONE', purpose: 'ENQUIRY' }] });
    // Given to a colleague by the rule: there is no lead page to open.
    await waitFor(() => expect(address()).toBe('/crm/leads'));
    expect(toast.success).toHaveBeenCalledWith('Asha Menon was added and given to a colleague');
  });

  it('opens and closes with the address, also when the list is on the screen already', async () => {
    show('/crm/leads', { '/crm/leads': <><LeadsPage /><Go /></>, '/crm/leads/new': <><LeadsPage adding /><Go /></> });
    await screen.findByRole('link', { name: 'Ravi Kumar' });
    expect(screen.queryByRole('dialog')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'To new' }));
    expect(form()).toBeInTheDocument();
    fireEvent.click(screen.getByText('Back'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: 'Add lead' }));
    fireEvent.click(within(form()).getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('shows the open lead of the next number, after the one before was put aside', async () => {
    const known = (id: string, name: string) => ({ ...nobody, leads: [lead({ id, name })] });
    answerGet(api.get, { ...answers(), '/crm/leads/check': ({ phone: typed }: Record<string, unknown>) => (typed === '9000022233' ? known('l-meena', 'Meena') : known('l-divya', 'Divya')) });
    open('/crm/leads/new');
    type(phone(), '9000022233');
    await screen.findByText('Meena already has an open lead');
    fireEvent.click(screen.getByRole('button', { name: 'This is a new enquiry' }));
    type(phone(), '9000033344');
    expect(await screen.findByText('Divya already has an open lead')).toBeInTheDocument();
  });

  it('says that a number is not known yet, asking in the shop of the lead', async () => {
    open('/crm/leads/new');
    type(phone(), '90000 54321');
    expect(await screen.findByText('Checked while you type. Not known yet.')).toBeInTheDocument();
    expect(asked('/crm/leads/check')).toEqual([{ phone: '90000 54321', shopId: SHOP.id }]);
  });

  it('checks again when another shop is chosen', async () => {
    signIn({ shops: [SHOP, OTHER_SHOP] });
    open('/crm/leads/new');
    type(phone(), '90000 54321');
    await waitFor(() => expect(asked('/crm/leads/check')).toHaveLength(1));
    fireEvent.click(screen.getByText('More details'));
    choose(within(form()).getByRole('combobox', { name: 'Shop', hidden: true }), OTHER_SHOP.name);
    await waitFor(() => expect(asked('/crm/leads/check').at(-1)).toEqual({ phone: '90000 54321', shopId: OTHER_SHOP.id }));
  });

  it('offers the open lead of a known person, or a new enquiry', async () => {
    check = { ...nobody, leads: [lead({ id: 'l-meena', name: 'Meena Sundaram', need: 'Sofa set' })] };
    open('/crm/leads/new');
    type(phone(), '90000 22233');
    expect(await screen.findByText('Meena Sundaram already has an open lead')).toBeInTheDocument();
    expect(form()).toHaveTextContent('Sofa set. Owner: Priya S.');
    fireEvent.click(screen.getByRole('button', { name: 'This is a new enquiry' }));
    expect(screen.queryByText('Meena Sundaram already has an open lead')).toBeNull();
    expect(within(form()).getByLabelText('Name')).toHaveValue('Meena Sundaram');
  });

  it('tells of a colleague and of another shop without their details', async () => {
    check = { ...nobody, colleague: true, knownElsewhere: true };
    open('/crm/leads/new');
    type(phone(), '90000 77788');
    expect(await screen.findByText('A colleague already works with this person')).toBeInTheDocument();
    expect(screen.getByText('Already known in the company')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open that lead' })).toBeNull();
  });

  it('keeps what was typed when the save fails, and empties it for another lead', async () => {
    api.post.mockRejectedValueOnce(refusal(400, 'BAD_REQUEST', 'Choose a shop')).mockResolvedValueOnce(ok({ id: 'l-new', givenAway: true }));
    open('/crm/leads/new');
    await within(form()).findByRole('button', { name: 'Walk-in' });
    fireEvent.click(within(form()).getByRole('button', { name: 'Save lead' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Type the name');
    const name = within(form()).getByLabelText('Name');
    type(name, 'Asha');
    fireEvent.click(within(form()).getByRole('checkbox', { name: 'Offers on WhatsApp' }));
    fireEvent.click(within(form()).getByRole('button', { name: 'Save and add another' }));
    expect(await screen.findByText('Choose a shop')).toBeInTheDocument();
    expect(name).toHaveValue('Asha');
    await act(async () => { fireEvent.click(within(form()).getByRole('button', { name: 'Save and add another' })); });
    await waitFor(() => expect(name).toHaveValue(''));
    expect(within(form()).getByRole('checkbox', { name: 'Offers on WhatsApp' })).not.toBeChecked();
    expect(form()).toBeInTheDocument();
  });
});

describe('AI scores in the lead list', () => {
  const scoring = () => setup({ features: { ...setup().document.features, aiScore: true } });

  it('marks the rows, and filters by score or to those to check by call', async () => {
    answerGet(api.get, { ...answers(), '/crm/setup': scoring(), '/crm/leads': page([lead({ temperature: 'HOT', verify: 'PENDING', marks: ['JUNK'] })]) });
    open();
    const row = (await screen.findByRole('link', { name: 'Ravi Kumar' })).closest('tr')!;
    await waitFor(() => expect(row).toHaveTextContent('Hot'));
    expect(row).toHaveTextContent('Check by call');
    choose(screen.getByRole('combobox', { name: 'AI score' }), 'Cold');
    await waitFor(() => expect(asked('/crm/leads').at(-1)).toMatchObject({ temperature: 'COLD' }));
    fireEvent.click(screen.getByRole('button', { name: 'Check by call' }));
    await waitFor(() => expect(asked('/crm/leads').at(-1)).toMatchObject({ verify: 'true', temperature: 'COLD' }));
    expect(address()).toContain('verify=true');
    fireEvent.click(screen.getByRole('button', { name: 'All' }));
    await waitFor(() => expect(asked('/crm/leads').at(-1)).not.toHaveProperty('verify'));
  });

  it('offers no such filter while scoring is off, and shows no old score', async () => {
    answerGet(api.get, { ...answers(), '/crm/leads': page([lead({ temperature: 'HOT', verify: 'PENDING' })]) });
    open();
    const row = (await screen.findByRole('link', { name: 'Ravi Kumar' })).closest('tr')!;
    expect(row).not.toHaveTextContent('Hot');
    expect(row).not.toHaveTextContent('Check by call');
    expect(screen.queryByRole('combobox', { name: 'AI score' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Check by call' })).toBeNull();
  });
});
