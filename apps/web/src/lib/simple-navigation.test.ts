import { describe, expect, it } from 'vitest';
import { NAV_GROUPS, activeSidebarItem, groupForPath, resolveGroup, sidebarItems } from './simple-navigation';
import type { AuthUser } from '@/store/authStore';

const owner = { id: 'u', name: 'Owner', role: 'OWNER', permissions: [] } as unknown as AuthUser;

describe('simple navigation model', () => {
  it('puts every page in exactly one group', () => {
    const ids = NAV_GROUPS.flatMap((group) => group.entries.map((entry) => entry.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('keeps stock operations, Receive stock included, under Stock and none under Products', () => {
    expect(groupForPath('/goods-issues')).toBe('stock');
    expect(groupForPath('/goods-issues/new')).toBe('stock');
    expect(groupForPath('/stock-transfers')).toBe('stock');
    expect(groupForPath('/stock-transfers/new')).toBe('stock');
    expect(groupForPath('/storage-locations')).toBe('stock');
    expect(groupForPath('/barcode-print')).toBe('stock');
    expect(groupForPath('/goods-receipts')).toBe('stock');
    expect(groupForPath('/goods-receipts/new')).toBe('stock');
    expect(groupForPath('/products')).toBeNull();
    expect(groupForPath('/products/new')).toBeNull();
  });

  it('does not confuse pages that share a word', () => {
    expect(groupForPath('/sales')).toBe('selling');
    expect(groupForPath('/sales-something')).toBeNull();
    expect(groupForPath('/settings')).toBeNull();
  });

  it('routes the sidebar entries to the pages the spec names', () => {
    const paths = Object.fromEntries(sidebarItems(owner, null).map((item) => [item.label, item.path]));
    expect(paths).toMatchObject({
      Products: '/products',
      Stock: '/warehouse',
      Buying: '/tools?section=buying',
      Selling: '/tools?section=selling',
      People: '/tools?section=people',
      Reports: '/reports',
      'More tools': '/tools',
    });
  });

  it('links Receive stock, Send stock and Move stock to their existing sections', () => {
    const entry = (group: 'stock' | 'buying', id: string) => resolveGroup(group, owner, null)?.entries.find((e) => e.id === id)?.path;
    expect(entry('stock', 'goods-receipts')).toBe('/goods-receipts');
    expect(entry('buying', 'goods-receipts')).toBeUndefined();
    expect(entry('stock', 'goods-issues')).toBe('/goods-issues');
    expect(entry('stock', 'stock-transfers')).toBe('/stock-transfers');
  });

  it('marks the sidebar entry for a URL', () => {
    expect(activeSidebarItem('/goods-receipts/new')).toBe('stock');
    expect(activeSidebarItem('/goods-issues')).toBe('stock');
    expect(activeSidebarItem('/tools', '?section=people')).toBe('people');
    expect(activeSidebarItem('/tools', '?section=nope')).toBe('more');
    expect(activeSidebarItem('/help')).toBeNull();
    expect(activeSidebarItem('/accounting/chart')).toBe('more');
  });
});
