import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import { SALES_RIGHTS, answerGet, ok, refusal, setup, show, signIn } from '../test-kit';
import PointsCard, { CustomerPoints, type Points } from './PointsCard';

const api = vi.hoisted(() => ({ get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn() }));
vi.mock('@/api/client', () => ({ api }));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn(), message: vi.fn() } }));

const points = (more: Partial<Points> = {}): Points => ({ customer: { id: 'k-1', name: 'Ravi Kumar' }, balance: 30, ends: { points: 10, on: '2027-06-30' }, mayCorrect: false, total: 1, entries: [{ id: 'e-1', kind: 'SALE', points: 30, onDay: '2026-12-01', expiresOn: null, about: 'INV-7', note: null, by: null }], ...more });
const open = (answer: unknown) => {
  answerGet(api.get, { '/crm/loyalty/customers/k-1': answer, '/crm/setup': setup({ features: { ...setup().document.features, loyalty: true } }) });
  show('/x', { '/x': <PointsCard customerId="k-1" /> });
};

describe('the points of a customer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    signIn();
  });

  it('shows the balance and writes down what was used, never more than there is', async () => {
    api.post.mockResolvedValue(ok(points({ balance: 10 })));
    open(points());
    expect(await screen.findByText('Invoice INV-7')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Correct' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Points were used' }));
    const dialog = screen.getByRole('dialog');
    // It must be clear that nobody gets a discount by this.
    expect(dialog).toHaveTextContent('It changes no invoice and no price');
    const type = (value: string) => fireEvent.change(within(dialog).getByLabelText('How many?'), { target: { value } });
    type('31');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('There are 30 points')).toBeInTheDocument();
    type('20');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/loyalty/customers/k-1/used', { points: 20, note: '', key: expect.any(String) }));
  });

  it('a manager corrects with a reason', async () => {
    api.post.mockResolvedValue(ok(points()));
    open(points({ mayCorrect: true }));
    fireEvent.click(await screen.findByRole('button', { name: 'Correct' }));
    const dialog = screen.getByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText('How many?'), { target: { value: '-5' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    expect(within(dialog).getByText('Say why')).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText('Why?'), { target: { value: 'Typed twice' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.post).toHaveBeenCalledWith('/crm/loyalty/customers/k-1/correct', { points: -5, note: 'Typed twice', key: expect.any(String) }));
  });

  it('is no card for who may not see customers, and asks nothing where the CRM is off', async () => {
    open(refusal(403, 'FORBIDDEN', 'No'));
    await waitFor(() => expect(screen.queryByText('Loading…')).toBeNull());
    expect(screen.queryByRole('region', { name: 'Points' })).toBeNull();
    api.get.mockClear();
    show('/y', { '/y': <CustomerPoints customerId="k-1" /> });
    expect(api.get).not.toHaveBeenCalled();
  });

  it('stands on the customer in Inventory where the CRM is on', async () => {
    signIn({ permissions: SALES_RIGHTS, config: { modules: { crm: { usable: true } } } });
    answerGet(api.get, { '/crm/loyalty/customers/k-1': points(), '/crm/setup': setup({ features: { ...setup().document.features, loyalty: true } }) });
    show('/z', { '/z': <CustomerPoints customerId="k-1" /> });
    await waitFor(() => expect(screen.getByRole('region', { name: 'Points' })).toHaveTextContent('30 points'));
  });
});
