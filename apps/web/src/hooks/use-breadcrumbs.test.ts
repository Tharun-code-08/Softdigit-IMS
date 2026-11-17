import { describe, expect, it } from 'vitest';
import { withAppCrumb } from './use-breadcrumbs';
import type { ResolvedApp } from '@/lib/apps/types';

const accounting = { id: 'accounting', title: 'Accounting', homePath: '/accounting', sections: [] } as unknown as ResolvedApp;

describe('withAppCrumb', () => {
  it('replaces Home with the app and drops a crumb repeating its name', () => {
    const items = [{ label: 'Home', href: '/dashboard' }, { label: 'Accounting', href: '/accounting' }, { label: 'Journals' }];
    expect(withAppCrumb(items, accounting)).toEqual([{ label: 'Accounting', href: '/accounting' }, { label: 'Journals' }]);
  });
  it('puts the app in front of crumbs without Home', () => {
    expect(withAppCrumb([{ label: 'Statements' }], accounting)).toEqual([{ label: 'Accounting', href: '/accounting' }, { label: 'Statements' }]);
  });
  it('shows a repeated crumb once', () => {
    const items = [{ label: 'Home', href: '/' }, { label: 'Settings', href: '/settings' }, { label: 'Settings' }];
    expect(withAppCrumb(items, accounting)).toEqual([{ label: 'Accounting', href: '/accounting' }, { label: 'Settings' }]);
  });
  it('keeps the crumbs unchanged with no app', () => {
    expect(withAppCrumb([{ label: 'Home', href: '/' }], null)).toEqual([{ label: 'Home', href: '/' }]);
  });
});
