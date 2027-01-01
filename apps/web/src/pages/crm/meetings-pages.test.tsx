import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { ME, SHOP, answerGet, meeting, ok, setup, show, signIn } from '@/features/crm/test-kit';
import { choose } from '@/test/choose';
import { CrmCalendarPage } from './CrmCalendarPage';
import { MyDayPage } from './MyDayPage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api: { ...api, defaults: { baseURL: 'https://shop.test/api/v1' } } }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const features = (more: object) => setup({ features: { ...setup().document.features, ...more } });
const DAY = { overdue: [], today: [], fresh: [], tasks: { overdue: [], today: [] }, meetings: { today: [], open: [] }, birthdays: [] };
const STAFF = [{ id: 'u-arun', name: 'Arun M' }, { id: ME, name: 'Priya S' }];

// The switch of a form measures itself.
vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });

beforeEach(() => {
  vi.clearAllMocks();
  signIn();
});

describe('meetings in My day', () => {
  const open = (day: object, on = features({ meetings: true })) => {
    answerGet(api.get, { '/crm/setup': on, '/crm/my-day': { ...DAY, ...day }, [`/crm/shops/${SHOP.id}/staff`]: STAFF, '/crm/meetings/people': [{ id: 'c-ravi', name: 'Ravi Kumar', email: 'ravi@shop.test', main: true, refusal: null }, { id: 'c-meena', name: 'Meena', email: null, main: false, refusal: 'No email address' }] });
    show('/crm/my-day', { '/crm/my-day': <MyDayPage /> });
  };

  it('shows who comes, and asks about one that is over', async () => {
    api.post.mockResolvedValue(ok(meeting({ state: 'HELD' })));
    open({ meetings: { today: [meeting({ people: [{ id: 'c-ravi', name: 'Ravi Kumar', phone: null, invite: 'NOT_ALLOWED', inviteNote: 'No email address', invitedAt: null }] })], open: [meeting({ id: 'm-old', title: 'Old talk', startsAt: '2026-01-02T10:00:00.000Z', endsAt: '2026-01-02T11:00:00.000Z' })] } });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Meetings today' })).toHaveTextContent('Ravi Kumar (not invited: No email address)'));
    fireEvent.click(within(screen.getByRole('region', { name: 'How did these meetings go?' })).getByRole('button', { name: 'How did it go? Old talk' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What came of it?'), { target: { value: ' Wants teak ' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/meetings/m-old/finish', { state: 'HELD', outcome: 'Wants teak' }));
  });

  it('plans one that hangs on nothing, with a colleague', async () => {
    api.post.mockResolvedValue(ok({ ...meeting(), clash: true }));
    open({});
    fireEvent.click(await screen.findByRole('button', { name: 'Plan a meeting' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plan the meeting' }));
    expect(within(dialog).getByText('Type what the meeting is about')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('What is it about?'), { target: { value: 'Look at the hall' } });
    choose(within(dialog).getByRole('combobox', { name: 'How long?' }), '1 hour');
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Arun M' }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Plan the meeting' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/meetings', expect.objectContaining({ title: 'Look at the hall', minutes: 60, hostId: ME, colleagueIds: ['u-arun'], contactIds: [], shopId: SHOP.id })));
    expect(api.post.mock.calls[0]![1]).not.toHaveProperty('invite');
  });

  it('changes only what was changed, and says who gets no invitation', async () => {
    api.patch.mockResolvedValue(ok({ ...meeting(), clash: false }));
    open({ meetings: { today: [meeting()], open: [] } });
    fireEvent.click(await screen.findByRole('button', { name: 'Change Look at the hall' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.click(await within(dialog).findByRole('checkbox', { name: 'Meena' }));
    fireEvent.click(within(dialog).getByRole('checkbox', { name: /Send them an invitation/ }));
    expect(within(dialog).getByText('Meena gets none. No email address.')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.patch).toHaveBeenCalled());
    expect(JSON.parse(JSON.stringify(api.patch.mock.calls[0]))).toEqual(['/crm/meetings/m-hall', { contactIds: ['c-meena'], invite: true }]);
  });

  it('has nothing of it while it is switched off, and names whose birthday it is', async () => {
    open({ meetings: null, birthdays: [{ id: 'c-ravi', name: 'Ravi Kumar', phone: '+91 90000 12345' }] }, setup());
    expect(await screen.findByRole('region', { name: 'Birthdays today' })).toHaveTextContent('Ravi Kumar');
    expect(screen.queryByRole('button', { name: 'Plan a meeting' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Visits' })).toBeNull();
  });
});

describe('visits in My day', () => {
  const visit = (more: object = {}) => ({ id: 'v-1', onDay: '2026-12-29', position: 0, purpose: 'Samples', checkedInAt: null, checkedOutAt: null, outcome: null, who: { id: ME, name: 'Priya S' }, shop: SHOP, about: { kind: 'person', id: 'c-ravi', name: 'Ravi Kumar', phone: null, address: 'Chennai' }, mine: true, mayPlan: true, places: { in: null, out: null }, ...more });
  const open = (visits: object[]) => {
    answerGet(api.get, { '/crm/setup': features({ visits: true }), '/crm/my-day': DAY, '/crm/visits': visits });
    show('/crm/my-day?view=visits', { '/crm/my-day': <MyDayPage /> });
  };
  const position = vi.fn();
  beforeEach(() => { position.mockReset(); Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: position } }); });

  it('asks for the place only when somebody checks in, and checks in without one too', async () => {
    api.post.mockResolvedValue(ok(visit()));
    open([visit(), visit({ id: 'v-2', position: 1, about: null, mine: false, mayPlan: false })]);
    const button = await screen.findByRole('button', { name: 'Check in: Ravi Kumar' });
    expect(screen.getAllByRole('button', { name: /^Check in/ })).toHaveLength(1);
    expect(position).not.toHaveBeenCalled();
    position.mockImplementationOnce((found: (at: object) => void) => found({ coords: { latitude: 13, longitude: 80, accuracy: 9 } }));
    fireEvent.click(button);
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/visits/v-1/check-in', { place: { latitude: 13, longitude: 80, accuracy: 9 } }));
    position.mockImplementationOnce((_found: unknown, refused: () => void) => refused());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Check in: Ravi Kumar' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Check in: Ravi Kumar' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/crm/visits/v-1/check-in', {}));
  });

  it('checks out with what came of it, and changes the order', async () => {
    api.post.mockResolvedValue(ok(visit()));
    position.mockImplementation((_found: unknown, refused: () => void) => refused());
    open([visit({ checkedInAt: '2026-12-29T05:00:00.000Z', places: { in: { latitude: 13, longitude: 80, accuracy: 9 }, out: null } }), visit({ id: 'v-2', position: 1, about: { kind: 'customer', id: 'k-1', name: 'Meena', phone: null, address: null } })]);
    expect(await screen.findByRole('link', { name: 'Came at, exact to 9 m' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Move Ravi Kumar down' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/visits/order', { ids: ['v-2', 'v-1'] }));
    fireEvent.click(screen.getByRole('button', { name: 'Check out: Ravi Kumar' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What came of it?'), { target: { value: 'Wants teak' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Check out' }));
    await waitFor(() => expect(api.post).toHaveBeenLastCalledWith('/crm/visits/v-1/check-out', { met: true, outcome: 'Wants teak' }));
  });
});

describe('the calendar', () => {
  const month = { month: '2026-12', timeZone: 'Asia/Kolkata', followUps: [], deals: [], tasks: [], meetings: [{ id: 'm-hall', day: '2026-12-29', startsAt: '2026-12-29T11:30:00.000Z', title: 'Look at the hall', done: false, owner: 'Priya S' }] };
  const page = { id: 'b-1', title: 'Visit us', intro: '', minutes: 30, gapMinutes: 0, noticeHours: 4, daysAhead: 14, place: null, link: null, active: true, shop: SHOP, hosts: [{ id: ME, name: 'Priya S' }], path: '/api/v1/public/crm/book/abc', booked: 2 };

  it('has the meetings, and the booking pages with their address', async () => {
    api.post.mockResolvedValue(ok({ id: 'b-2' }));
    answerGet(api.get, { '/crm/setup': features({ meetings: true, booking: true }), '/crm/calendar': month, '/crm/booking-pages': { base: null, protection: true, pages: [page] }, '/crm/calendar-feed': { since: null } });
    show('/crm/calendar', { '/crm/calendar': <CrmCalendarPage /> });
    expect(await screen.findByText(/Look at the hall/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Booking page and your own calendar' }));
    expect(await screen.findByRole('textbox', { name: 'Address of Visit us' })).toHaveValue('https://shop.test/api/v1/public/crm/book/abc');
    // Customers booked on it: it is closed, not deleted.
    expect(screen.queryByRole('button', { name: 'Delete Visit us' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'New booking page' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('What does the customer book?'), { target: { value: 'A call' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/booking-pages', { title: 'A call', intro: '', minutes: 30, gapMinutes: 0, noticeHours: 4, daysAhead: 14, place: null, link: null, active: false, shopId: SHOP.id, hostIds: [ME] }));
  });

  it('makes a private address, shown once', async () => {
    api.post.mockResolvedValue(ok({ base: 'https://api.shop.test', path: '/api/v1/public/crm/calendar/secret' }));
    answerGet(api.get, { '/crm/setup': features({ meetings: true }), '/crm/calendar': month, '/crm/calendar-feed': { since: null } });
    show('/crm/calendar?view=booking', { '/crm/calendar': <CrmCalendarPage /> });
    await waitFor(() => expect(screen.getByRole('button', { name: 'Make my address' })).toBeEnabled());
    fireEvent.click(screen.getByRole('button', { name: 'Make my address' }));
    expect(await screen.findByRole('textbox', { name: 'Your calendar address' })).toHaveValue('https://api.shop.test/api/v1/public/crm/calendar/secret');
    expect(screen.getByText(/shown only this once/)).toBeInTheDocument();
    expect(screen.queryByText('Booking pages')).toBeNull();
  });
});
