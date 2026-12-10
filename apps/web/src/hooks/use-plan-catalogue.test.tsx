import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { api } from '@/api/client';
import { GENERATED_CATALOGUE_2027 } from '@/lib/plan-catalogue';
import { resetPublicPlans, usePlanCatalogue, usePricingVersion } from './use-plan-catalogue';

vi.mock('@/api/client', () => ({ api: { get: vi.fn() } }));

const catalogues = (sentinel = 'Starter') => ({
  legacy: { ...GENERATED_CATALOGUE_2027, version: 'legacy', trialDays: 7, gstPercent: 0 },
  '2027': { ...GENERATED_CATALOGUE_2027, plans: GENERATED_CATALOGUE_2027.plans.map((plan) => (plan.id === 'PRO' ? { ...plan, name: sentinel } : plan)) },
});
const publicPlans = (defaultVersion: 'legacy' | '2027', sentinel?: string) => ({ data: { data: { defaultVersion, catalogues: catalogues(sentinel) } } });
const subscription = (version: 'legacy' | '2027') => ({ pricing: { version, planName: 'x', renewalDiscountPercent: null, trialDays: 7 } });

beforeEach(() => {
  vi.clearAllMocks();
  resetPublicPlans();
});
afterEach(cleanup);

describe('which plans apply', () => {
  it('a signed-in workspace follows its own subscription, whatever the public default is, and asks nothing for it', async () => {
    vi.mocked(api.get).mockResolvedValue(publicPlans('2027'));
    expect(renderHook(() => usePricingVersion({ subscription: subscription('legacy') })).result.current).toBe('legacy');
    expect(renderHook(() => usePricingVersion({ subscription: subscription('2027') })).result.current).toBe('2027');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a workspace whose subscription has not loaded (null) or does not say reads as legacy', () => {
    expect(renderHook(() => usePricingVersion({ subscription: null })).result.current).toBe('legacy');
    expect(renderHook(() => usePricingVersion({ subscription: {} })).result.current).toBe('legacy');
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a visitor is on legacy until the public catalogue answers, then on its default', async () => {
    vi.mocked(api.get).mockResolvedValue(publicPlans('2027'));
    const { result } = renderHook(() => usePricingVersion());
    expect(result.current).toBe('legacy');
    await waitFor(() => expect(result.current).toBe('2027'));
    expect(api.get).toHaveBeenCalledTimes(1);
    expect(api.get).toHaveBeenCalledWith('/public/plans');
  });

  it('a visitor stays on legacy when the platform default is legacy', async () => {
    vi.mocked(api.get).mockResolvedValue(publicPlans('legacy'));
    const { result } = renderHook(() => usePricingVersion());
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    await act(async () => undefined);
    expect(result.current).toBe('legacy');
  });

  it('a visitor stays on legacy when the request fails, and when the reply is not a catalogue', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('offline'));
    const failed = renderHook(() => usePricingVersion());
    await waitFor(() => expect(api.get).toHaveBeenCalled());
    await act(async () => undefined);
    expect(failed.result.current).toBe('legacy');

    resetPublicPlans();
    vi.mocked(api.get).mockResolvedValue({ data: { data: { stage: 'PLAN', firstName: 'Asha' } } });
    const garbage = renderHook(() => usePricingVersion());
    await waitFor(() => expect(api.get).toHaveBeenCalledTimes(2));
    await act(async () => undefined);
    expect(garbage.result.current).toBe('legacy');
  });

  it('an explicit version wins and asks nothing', () => {
    expect(renderHook(() => usePricingVersion({ version: '2027' })).result.current).toBe('2027');
    expect(api.get).not.toHaveBeenCalled();
  });
});

describe('the catalogue content', () => {
  it('under 2027 paints the checked-in copy at once, then the server’s catalogue when it arrives', async () => {
    vi.mocked(api.get).mockResolvedValue(publicPlans('2027', 'Starter Plus'));
    const { result } = renderHook(() => usePlanCatalogue({ subscription: subscription('2027') }));
    expect(result.current.version).toBe('2027');
    expect(result.current.catalogue).toBe(GENERATED_CATALOGUE_2027);
    expect(result.current.trialDays).toBe(15);
    await waitFor(() => expect(result.current.catalogue?.plans[1].name).toBe('Starter Plus'));
    expect(result.current.gstPercent).toBe(18);
  });

  it('under 2027 keeps the checked-in copy when the request fails', async () => {
    vi.mocked(api.get).mockRejectedValue(new Error('offline'));
    const { result } = renderHook(() => usePlanCatalogue({ subscription: subscription('2027') }));
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.catalogue).toBe(GENERATED_CATALOGUE_2027);
  });

  it('under legacy gives no catalogue (today’s screens draw from PLAN_CATALOG), the 7-day trial, and no request', () => {
    const { result } = renderHook(() => usePlanCatalogue({ subscription: subscription('legacy') }));
    expect(result.current).toMatchObject({ version: 'legacy', catalogue: null, trialDays: 7 });
    expect(api.get).not.toHaveBeenCalled();
  });

  it('a visitor on a legacy platform reads the trial length from the legacy catalogue', async () => {
    vi.mocked(api.get).mockResolvedValue({ data: { data: { defaultVersion: 'legacy', catalogues: { ...catalogues(), legacy: { ...catalogues().legacy, trialDays: 10 } } } } });
    const { result } = renderHook(() => usePlanCatalogue());
    await waitFor(() => expect(result.current.trialDays).toBe(10));
    expect(result.current.catalogue).toBeNull();
  });
});
