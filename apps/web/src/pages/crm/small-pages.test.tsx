import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { OTHER_SHOP, SALES_RIGHTS, SHOP, answerGet, lead, ok, page, setup, show, signIn } from '@/features/crm/test-kit';
import { CrmDashboardPage } from './CrmDashboardPage';
import { MyDayPage } from './MyDayPage';
import { OrganisationsPage } from './OrganisationsPage';
import { PeoplePage } from './PeoplePage';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('@/components/AppLayout', () => ({ AppLayout: ({ children }: { children: React.ReactNode }) => <>{children}</> }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true, now: new Date(2026, 11, 29, 11, 0) });
  vi.clearAllMocks();
  signIn();
});
afterEach(() => vi.useRealTimers());

describe('My day', () => {
  const open = (day: object) => {
    answerGet(api.get, { '/crm/setup': setup(), '/crm/my-day': { overdue: [], today: [], fresh: [], ...day } });
    show('/crm/my-day', { '/crm/my-day': <MyDayPage /> });
  };

  it('lists what is late, what is today and who is new, and goes on to the call form', async () => {
    const plan = (day: number, hour: number, body: string | null) => ({ id: 'f', dueAt: new Date(2026, 11, day, hour).toISOString(), body });
    open({
      overdue: [{ ...lead({ id: 'l-meena', name: 'Meena Sundaram' }), followUp: plan(28, 17, 'Send photos') }],
      today: [{ ...lead(), followUp: plan(29, 16, null) }],
      fresh: [lead({ id: 'l-farhan', name: 'Farhan Ali', phone: null, createdAt: new Date(2026, 11, 29, 10, 50).toISOString() })],
    });
    expect(await screen.findByRole('region', { name: 'Overdue' })).toHaveTextContent(/Meena SundaramYesterday, 5:00 pmSend photos/i);
    // Without a note of the follow-up, what they need says enough.
    expect(screen.getByRole('region', { name: 'Today' })).toHaveTextContent(/Ravi Kumar4:00 pm20 office chairs/i);
    await waitFor(() => expect(screen.getByRole('region', { name: 'New for you' })).toHaveTextContent('10 minutes ago, walk-in'));
    // Nobody can be called without a number.
    expect(screen.queryByRole('link', { name: 'Call Farhan Ali' })).toBeNull();
    const call = screen.getByRole('link', { name: 'Call Meena Sundaram' });
    expect(call).toHaveAttribute('href', 'tel:+919000012345');
    fireEvent.click(call);
    expect(screen.getByTestId('address')).toHaveTextContent('/crm/leads/l-meena?call=1');
  });

  it('says when nothing is planned', async () => {
    open({});
    expect(await screen.findByText('Nothing planned for today')).toBeInTheDocument();
  });
});

describe('People', () => {
  const person = (id: string, name: string, shop = SHOP) => ({ id, name, phone: '9000012345', email: null, city: null, organisation: null, customerId: null, shop, leads: [{ id: `l-${id}`, need: 'Chairs', statusKey: 'new', createdAt: '2026-12-28T04:42:00.000Z' }] });
  const open = () => {
    answerGet(api.get, { '/crm/setup': setup(), '/crm/people': page([person('a', 'Ravi'), person('b', 'Ravi K'), person('c', 'Meena', OTHER_SHOP)]) });
    return show('/crm/people', { '/crm/people': <PeoplePage /> });
  };

  it('shows people with their leads; only a manager merges', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:company'] });
    open();
    expect((await screen.findAllByRole('link', { name: 'Chairs' }))[0]).toHaveAttribute('href', '/crm/leads/l-a');
    expect(screen.queryByRole('checkbox')).toBeNull();
  });

  it('merges two of one shop into the one that is chosen to stay', async () => {
    signIn({ permissions: [...SALES_RIGHTS, 'crm_lead:manage'], shops: [SHOP, OTHER_SHOP] });
    api.post.mockResolvedValue(ok({ id: 'b' }));
    open();
    fireEvent.click(await screen.findByRole('checkbox', { name: 'Choose Ravi' }));
    const merge = screen.getByRole('button', { name: 'Merge the two' });
    expect(merge).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Meena' }));
    expect(merge).toBeDisabled();
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Meena' }));
    fireEvent.click(screen.getByRole('checkbox', { name: 'Choose Ravi K' }));
    fireEvent.click(merge);
    const dialog = screen.getByRole('dialog');
    fireEvent.click(within(dialog).getByRole('radio', { name: /Ravi K/ }));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Merge' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/people/merge', { keepId: 'b', otherId: 'a' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('Organisations', () => {
  it('leads to the leads of a company, closed ones too', async () => {
    answerGet(api.get, { '/crm/organisations': page([{ id: 'o', name: 'GK & Sons', gstin: null, city: 'Chennai', shop: SHOP, people: [{ id: 'a', name: 'Ganesh' }], leads: 2 }]) });
    show('/crm/organisations', { '/crm/organisations': <OrganisationsPage /> });
    const link = await screen.findByRole('link', { name: '2 leads of GK & Sons' });
    expect(new URL(link.getAttribute('href')!, 'http://x').searchParams.get('q')).toBe('GK & Sons');
  });
});

describe('Dashboard', () => {
  it('says that it is switched off', async () => {
    answerGet(api.get, { '/crm/setup': setup({ features: { ...setup().document.features, dashboard: false } }), '/crm/dashboard': new Error('refused') });
    show('/crm/dashboard', { '/crm/dashboard': <CrmDashboardPage /> });
    expect(await screen.findByText('The dashboard is switched off')).toBeInTheDocument();
  });

  it('compares with the time before, and says how the rate is worked out', async () => {
    const asked: unknown[] = [];
    answerGet(api.get, {
      '/crm/dashboard': (params: { days: number }) => {
        asked.push(params.days);
        return {
          days: params.days, open: 9, today: 1, overdue: 2, qualified: 3, newThisWeek: 4, added: { now: 12, before: 15 }, converted: { now: 3, before: 3 }, conversionRate: 25, averageHoursToFirstContact: 0.5,
          statuses: [{ key: 'new', name: 'New', kind: 'NEW', leads: 5 }], sources: [{ key: 'walk_in', name: 'Walk-in', leads: 8, converted: 2 }], people: [{ id: null, name: 'Unassigned', leads: 4, converted: 0 }],
        };
      },
    });
    show('/crm/dashboard', { '/crm/dashboard': <CrmDashboardPage /> });
    expect(await screen.findByRole('group', { name: 'New leads' })).toHaveTextContent('123 fewer than the 30 days before (15)');
    expect(screen.getByRole('group', { name: 'Became customers' })).toHaveTextContent('Same as the 30 days before');
    expect(screen.getByRole('group', { name: 'Conversion rate' })).toHaveTextContent('25%3 of 12 leads');
    expect(screen.getByRole('group', { name: 'Time to the first talk' })).toHaveTextContent('30 min');
    expect(screen.getByText(/of the leads added in the last 30 days, the share that are customers today/)).toBeInTheDocument();
    expect(within(screen.getByRole('region', { name: /By source/ })).getByRole('row', { name: 'Walk-in 8 2 25%' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '7 days' }));
    await waitFor(() => expect(asked).toEqual([30, 7]));
  });
});
