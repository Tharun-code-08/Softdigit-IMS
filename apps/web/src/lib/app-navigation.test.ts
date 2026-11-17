import { describe, expect, it } from 'vitest';
import { buildNavCommands, filterNavCommands } from './app-navigation';
import type { ResolvedApp } from './apps/types';

const link = (id: string, path: string, extra: Partial<ResolvedApp['sections'][number]['links'][number]> = {}) => ({
  id, label: id, hint: `${id} hint`, path, app: 'inventory' as const, sectionId: 's', locked: false, ...extra,
});
const apps: ResolvedApp[] = [
  { id: 'inventory', title: 'Inventory', description: '', icon: 'Package', homePath: '/dashboard', sections: [
    { id: 's', title: 'Parties', icon: 'Users', links: [link('Customers', '/customers', { actions: [{ label: 'Add customer', path: '/customers/new' }] }), link('Locked page', '/locked', { locked: true })] },
  ] },
  { id: 'accounting', title: 'Accounting', description: '', icon: 'Calculator', homePath: '/accounting', sections: [
    { id: 'b', title: 'Billing', icon: 'Receipt', links: [link('Customer bills', '/invoices', { app: 'accounting' as never, actions: [{ label: 'New invoice', path: '/invoices/new' }] }), link('Customers', '/customers', { app: 'accounting' as never })] },
  ] },
] as never;

describe('buildNavCommands', () => {
  const commands = buildNavCommands(apps);
  it('lists pages under "App · Section", once each, without locked pages', () => {
    const pages = commands.filter((c) => c.section !== 'Actions' && c.section !== 'General');
    expect(pages.map((c) => [c.label, c.section])).toEqual([['Customers', 'Inventory · Parties'], ['Customer bills', 'Accounting · Billing']]);
  });
  it("offers each page's quick actions", () => {
    expect(commands.filter((c) => c.section === 'Actions').map((c) => c.path)).toEqual(['/customers/new', '/invoices/new']);
  });
  it('finds an action by its words and a page by its app', () => {
    expect(filterNavCommands(commands, 'new invoice').map((c) => c.path)).toEqual(['/invoices/new']);
    expect(filterNavCommands(commands, 'accounting').map((c) => c.path)).toContain('/invoices');
  });
  it('builds nothing but the general pages when no app is visible', () => {
    expect(buildNavCommands([]).map((c) => c.id)).toEqual(['notifications', 'tools', 'help']);
  });
});
