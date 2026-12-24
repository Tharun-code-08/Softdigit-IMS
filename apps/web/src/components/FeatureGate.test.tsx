import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { CachedMeConfig, MeConfig, ModuleBlock } from '@/api/me-config';
import { moduleKeyForPath } from '@/lib/module-routes';
import type { SubscriptionSnapshot } from '@/lib/plans';
import { useAuthStore, type AuthUser } from '@/store/authStore';
import { FeatureGate, resetConfirmedConfig } from './FeatureGate';

// The gate checks a stored "disabled" with the API once per page load; by default the API agrees with the store.
const fetchMeConfig = vi.fn<(userId: string, previous: CachedMeConfig | null) => Promise<CachedMeConfig>>();
vi.mock('@/api/me-config', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/api/me-config')>()),
  fetchMeConfig: (userId: string, previous: CachedMeConfig | null) => fetchMeConfig(userId, previous),
}));
import { TrialFeatureGate } from './TrialFeatureGate';

const user: AuthUser = { id: 'u1', email: 'u@example.com', name: 'U', role: 'OWNER', shopId: null, companyId: 'c1', permissions: [] };
const trial = (features: Record<string, boolean> = {}, isTrialExpired = false) => ({ plan: 'TRIAL', features, isTrialExpired }) as unknown as SubscriptionSnapshot;
const pro = { plan: 'PRO', features: {} } as unknown as SubscriptionSnapshot;

function withConfig(modules: Record<string, ModuleBlock | null>, role = 'OWNER') {
  const data: MeConfig = {
    version: 3,
    modules: Object.fromEntries(
      Object.entries(modules).map(([key, blockedBy]) => [
        key,
        { usable: blockedBy === null, blockedBy, label: key === 'contracts' ? 'Agreements' : key, config: { mandatoryFields: [], hiddenFields: [] } },
      ]),
    ),
    sidebar: [],
    preferences: {},
  };
  useAuthStore.getState().setSession('tok', { ...user, role });
  useAuthStore.getState().setMeConfig({ userId: user.id, etag: null, data });
}

const page = <p>Module page</p>;
const renderGate = (ui: React.ReactElement) => render(<MemoryRouter>{ui}</MemoryRouter>);

describe('FeatureGate', () => {
  beforeEach(() => {
    useAuthStore.getState().clear();
    useAuthStore.getState().setSession('tok', user);
    resetConfirmedConfig();
    fetchMeConfig.mockReset();
    fetchMeConfig.mockImplementation(async (_userId, previous) => previous!);
  });

  it.each([
    ['employees', 'plan', 'HR is not open at the moment'],
    ['employees', 'config', 'HR is not open at the moment'],
    ['notifications', 'plan', 'This module is not enabled for your organisation'],
  ] as const)('says nothing about plans to somebody who works only for HR: %s, blocked by %s', async (module, blockedBy, title) => {
    withConfig({ [module]: blockedBy });
    useAuthStore.getState().setUser({ ...user, role: 'STAFF', isHr: true });
    renderGate(<FeatureGate module={module}>{page}</FeatureGate>);
    expect(await screen.findByText(title)).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: /Upgrade/ })).not.toBeInTheDocument();
  });

  describe('plan gating', () => {
    it('shows the upgrade prompt on TRIAL for a feature the trial does not include', () => {
      renderGate(<FeatureGate subscription={trial({ purchaseOrders: true, contracts: false })} feature="contracts">{page}</FeatureGate>);
      expect(screen.getByText('Upgrade to access this feature')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Go to Upgrade' })).toHaveAttribute('href', '/upgrade');
      expect(screen.queryByText('Module page')).not.toBeInTheDocument();
    });

    it('says the trial has ended once it has (the API then reports every flag as false)', () => {
      renderGate(<FeatureGate subscription={trial({ purchaseOrders: false }, true)} feature="purchaseOrders">{page}</FeatureGate>);
      expect(screen.getByText('Your trial has ended')).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Go to Upgrade' })).toHaveAttribute('href', '/upgrade');
      expect(screen.queryByText('Module page')).not.toBeInTheDocument();
    });

    it('lets TRIAL through when the flag is on, and paid plans and unknown subscriptions always', () => {
      for (const subscription of [trial({ purchaseOrders: true }), pro, null, undefined]) {
        const { unmount } = renderGate(<FeatureGate subscription={subscription} feature="purchaseOrders">{page}</FeatureGate>);
        expect(screen.getByText('Module page')).toBeInTheDocument();
        unmount();
      }
    });

    it('keeps the plan prompt when the config also disables the module', () => {
      withConfig({ 'purchase-orders': 'config' });
      renderGate(<FeatureGate subscription={trial()} feature="purchaseOrders">{page}</FeatureGate>);
      expect(screen.getByText('Upgrade to access this feature')).toBeInTheDocument();
    });
  });

  describe('modules the plan does not include', () => {
    /** Marks `key` as blocked by the plan in the stored config, needing `requiredPlan`. */
    const planBlocked = (key: string, requiredPlan: 'PRO' | 'PLUS') => {
      withConfig({ [key]: 'plan' });
      const stored = useAuthStore.getState().meConfig!;
      const modules = { ...stored.data.modules, [key]: { ...stored.data.modules[key], requiredPlan } };
      useAuthStore.getState().setMeConfig({ ...stored, data: { ...stored.data, modules } });
    };

    it('shows an upgrade prompt naming Plus for a module only Plus has', async () => {
      planBlocked('dispatch', 'PLUS');
      renderGate(<FeatureGate subscription={pro} module="dispatch">{page}</FeatureGate>);
      expect(await screen.findByText('Upgrade to access this feature')).toBeInTheDocument();
      expect(screen.getByText(/part of the Plus plan/)).toBeInTheDocument();
      expect(screen.getByRole('link', { name: 'Go to Upgrade' })).toHaveAttribute('href', '/upgrade');
      expect(screen.queryByText('Module page')).not.toBeInTheDocument();
    });

    it('names Pro for a module that starts at Pro', async () => {
      planBlocked('eway-bills', 'PRO');
      renderGate(<FeatureGate subscription={trial({ invoices: true })} module="eway-bills">{page}</FeatureGate>);
      expect(await screen.findByText(/starts at the Pro plan/)).toBeInTheDocument();
    });

    it('checks a stored plan block with the API first, so the page opens straight after an upgrade', async () => {
      planBlocked('dispatch', 'PLUS');
      const stale = useAuthStore.getState().meConfig!;
      const modules = { ...stale.data.modules, dispatch: { ...stale.data.modules.dispatch, usable: true, blockedBy: null, requiredPlan: undefined } };
      fetchMeConfig.mockResolvedValue({ ...stale, etag: '"upgraded"', data: { ...stale.data, modules } });
      renderGate(<FeatureGate module="dispatch">{page}</FeatureGate>);
      expect(screen.getByText('Loading…')).toBeInTheDocument();
      expect(await screen.findByText('Module page')).toBeInTheDocument();
    });

    it('gates the point of sale by its own flag: invoicing is on the trial, the till is not', () => {
      renderGate(<FeatureGate subscription={trial({ invoices: true, pos: false })} feature="pos">{page}</FeatureGate>);
      expect(screen.getByText('Upgrade to access this feature')).toBeInTheDocument();
      const { unmount } = renderGate(<FeatureGate subscription={pro} feature="pos">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
      unmount();
    });
  });

  describe('parts of accounting by plan', () => {
    it('opens advanced accounting on Pro, and not on the trial', () => {
      const pro = { plan: 'PRO', features: { accounting: true, accountingStandard: true, accountingAdvanced: true } } as unknown as SubscriptionSnapshot;
      const first = renderGate(<FeatureGate subscription={pro} feature="accountingAdvanced">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
      first.unmount();
      renderGate(<FeatureGate subscription={trial({ accounting: false, accountingAdvanced: false })} feature="accountingAdvanced">{page}</FeatureGate>);
      expect(screen.getByText(/not part of the trial/)).toBeInTheDocument();
    });

    it('keeps e-invoicing for Plus, naming Plus on Pro', () => {
      const proWithout = { plan: 'PRO', features: { einvoicing: false } } as unknown as SubscriptionSnapshot;
      renderGate(<FeatureGate subscription={proWithout} feature="einvoicing">{page}</FeatureGate>);
      expect(screen.getByText(/part of the Plus plan/)).toBeInTheDocument();
    });

    it('opens everyday accounting on Pro but not on the trial', () => {
      const first = renderGate(<FeatureGate subscription={trial({ accounting: true, accountingStandard: false })} feature="accountingStandard">{page}</FeatureGate>);
      expect(screen.getByText(/not part of the trial/)).toBeInTheDocument();
      first.unmount();
      renderGate(<FeatureGate subscription={{ plan: 'PRO', features: { accountingStandard: true } } as unknown as SubscriptionSnapshot} feature="accountingStandard">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
    });

    it('leaves a paid plan through when an older API does not report the flag', () => {
      renderGate(<FeatureGate subscription={pro} feature="accountingAdvanced">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
    });
  });

  describe('Plus-only pages', () => {
    it('names Plus for enterprise reports and form studio on Pro, and opens them on Plus', () => {
      const proWithout = { plan: 'PRO', features: { reports: true, enterpriseReports: false, customization: false } } as unknown as SubscriptionSnapshot;
      for (const feature of ['enterpriseReports', 'customization'] as const) {
        const { unmount } = renderGate(<FeatureGate subscription={proWithout} feature={feature}>{page}</FeatureGate>);
        expect(screen.getByText(/part of the Plus plan/)).toBeInTheDocument();
        unmount();
      }
      const plus = { plan: 'PLUS', features: { enterpriseReports: true, customization: true } } as unknown as SubscriptionSnapshot;
      renderGate(<FeatureGate subscription={plus} feature="enterpriseReports">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
    });
  });

  describe('modules disabled by the organisation config', () => {
    it('shows "not enabled" with no upgrade prompt', async () => {
      withConfig({ contracts: 'config' });
      renderGate(<FeatureGate subscription={pro} feature="contracts">{page}</FeatureGate>);
      expect(await screen.findByText('This module is not enabled for your organisation')).toBeInTheDocument();
      expect(screen.getByText(/Agreements has been switched off/)).toBeInTheDocument();
      expect(screen.queryByText('Go to Upgrade')).not.toBeInTheDocument();
      expect(screen.queryByText('Module page')).not.toBeInTheDocument();
    });

    it('gates modules with no plan feature by module key', async () => {
      withConfig({ 'eway-bills': 'config' });
      renderGate(<FeatureGate module="eway-bills">{page}</FeatureGate>);
      expect(await screen.findByText('This module is not enabled for your organisation')).toBeInTheDocument();
    });

    it('checks a stored "disabled" with the API first: a module switched on since then opens', async () => {
      withConfig({ 'api-access': 'config' });
      const stale = useAuthStore.getState().meConfig!;
      const modules = { ...stale.data.modules, 'api-access': { ...stale.data.modules['api-access'], usable: true, blockedBy: null } };
      fetchMeConfig.mockResolvedValue({ ...stale, etag: '"new"', data: { ...stale.data, modules } });
      renderGate(<FeatureGate module="api-access">{page}</FeatureGate>);
      expect(screen.getByText('Loading…')).toBeInTheDocument();
      expect(screen.queryByText('This module is not enabled for your organisation')).not.toBeInTheDocument();
      expect(await screen.findByText('Module page')).toBeInTheDocument();
      expect(fetchMeConfig).toHaveBeenCalledWith('u1', stale);
      expect(useAuthStore.getState().meConfig?.etag).toBe('"new"');
    });

    it('checks once per page load, and keeps the stored answer when the check fails', async () => {
      withConfig({ contracts: 'config' });
      fetchMeConfig.mockRejectedValue(new Error('offline'));
      const { unmount } = renderGate(<FeatureGate module="contracts">{page}</FeatureGate>);
      expect(await screen.findByText('This module is not enabled for your organisation')).toBeInTheDocument();
      unmount();
      renderGate(<FeatureGate module="contracts">{page}</FeatureGate>);
      expect(screen.getByText('This module is not enabled for your organisation')).toBeInTheDocument();
      expect(fetchMeConfig).toHaveBeenCalledTimes(1);
    });

    it('links to the role home page, or the tools hub when home is the disabled module', async () => {
      withConfig({ contracts: 'config' }, 'OWNER');
      const { unmount } = renderGate(<FeatureGate module="contracts">{page}</FeatureGate>);
      expect(await screen.findByRole('link', { name: 'Go to your home page' })).toHaveAttribute('href', '/dashboard');
      unmount();

      withConfig({ 'purchase-orders': 'config' }, 'PURCHASE_MANAGER');
      renderGate(<FeatureGate module="purchase-orders">{page}</FeatureGate>);
      expect(screen.getByRole('link', { name: 'Go to your home page' })).toHaveAttribute('href', '/tools');
    });
  });

  describe('a page that needs more than one module (TDS: Compliance and Accounting)', () => {
    const tds = (
      <FeatureGate module="compliance" alsoNeeds={['accounting']}>
        {page}
      </FeatureGate>
    );

    it('opens when both are on, whatever the user may do in the other one', () => {
      for (const accounting of [null, 'permission', 'role'] as const) {
        withConfig({ compliance: null, accounting });
        const { unmount } = renderGate(tds);
        expect(screen.getByText('Module page')).toBeInTheDocument();
        unmount();
      }
    });

    it('names the module that is off, its own first', async () => {
      withConfig({ compliance: null, accounting: 'config' });
      const first = renderGate(tds);
      expect(await screen.findByText(/accounting has been switched off/)).toBeInTheDocument();
      expect(screen.queryByText('Module page')).not.toBeInTheDocument();
      first.unmount();

      withConfig({ compliance: 'config', accounting: 'config' });
      renderGate(tds);
      expect(screen.getByText(/compliance has been switched off/)).toBeInTheDocument();
    });

    it('asks for an upgrade when the plan leaves the other module out', async () => {
      withConfig({ compliance: null, accounting: 'plan' });
      renderGate(tds);
      expect(await screen.findByText('Upgrade to access this feature')).toBeInTheDocument();
    });

    it('a GST page needs Compliance only: it opens without the books, at the plan tier of its feature', async () => {
      withConfig({ compliance: null, accounting: 'config' });
      // The module named on the gate replaces the feature's own module (accounting), which is off here.
      const open = renderGate(<FeatureGate subscription={pro} feature="accountingStandard" module="compliance">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
      open.unmount();
      // The plan tier still applies: the trial has no everyday accounting, so no GSTR-2B.
      renderGate(<FeatureGate subscription={trial({ accounting: true })} feature="accountingStandard" module="compliance">{page}</FeatureGate>);
      expect(screen.getByText('Upgrade to access this feature')).toBeInTheDocument();
    });
  });

  it('leaves everything else to existing checks: usable, permission, role, no config loaded', () => {
    for (const blockedBy of [null, 'permission', 'role'] as const) {
      withConfig({ contracts: blockedBy });
      const { unmount } = renderGate(<FeatureGate subscription={pro} module="contracts">{page}</FeatureGate>);
      expect(screen.getByText('Module page')).toBeInTheDocument();
      unmount();
    }
    useAuthStore.getState().setMeConfig(null);
    renderGate(<FeatureGate module="contracts">{page}</FeatureGate>);
    expect(screen.getByText('Module page')).toBeInTheDocument();
    expect(fetchMeConfig).not.toHaveBeenCalled();
  });

  it('TrialFeatureGate is the same component, so existing usages are unchanged', async () => {
    expect(TrialFeatureGate).toBe(FeatureGate);
    withConfig({ invoices: 'config' });
    renderGate(<TrialFeatureGate subscription={pro} feature="invoices">{page}</TrialFeatureGate>);
    expect(await screen.findByText('This module is not enabled for your organisation')).toBeInTheDocument();
  });
});

describe('moduleKeyForPath', () => {
  it('maps module pages, including nested and renamed paths', () => {
    expect(moduleKeyForPath('/purchase-orders')).toBe('purchase-orders');
    expect(moduleKeyForPath('/rfqs/abc/compare')).toBe('rfqs');
    expect(moduleKeyForPath('/quotations/new')).toBe('sales-quotations');
    expect(moduleKeyForPath('/sales/123')).toBe('sales');
  });

  it('ignores pages that are not modules', () => {
    for (const path of ['/', '/profile', '/help', '/tools', '/workflow-engine']) {
      expect(moduleKeyForPath(path)).toBeNull();
    }
  });
});
