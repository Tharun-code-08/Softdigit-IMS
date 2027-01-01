import { useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { Search, Package, Users, Truck, ArrowRight, AlertCircle, ReceiptText, Receipt, ClipboardList } from '@/components/ui/icons';
import { Dialog, DialogContent, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { buildNavCommands, filterNavCommands } from '@/lib/app-navigation';
import { useAuthStore } from '@/store/authStore';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { api } from '@/api/client';
import { isOrgAdminUser } from '@/lib/roles';
import { useMeConfig } from '@/hooks/use-me-config';
import { useVisibleApps } from '@/lib/apps/use-active-app';
import { documentPath } from '@/lib/apps/document-links';

type SearchRecord = { id: string; label: string; code: string; kind: string; path: string; icon: typeof Package };
function rows(payload: unknown): Record<string, unknown>[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const body = payload as { data?: unknown; items?: unknown };
  if (Array.isArray(body.items)) return body.items;
  return body.data ? rows(body.data) : [];
}

export function CommandSpotlight({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return <Dialog open={open} onOpenChange={onOpenChange}><DialogContent className="erp-search-dialog sm:max-w-2xl">
    <SearchContent open={open} close={() => onOpenChange(false)} />
  </DialogContent></Dialog>;
}

function SearchContent({ open, close }: { open: boolean; close: () => void }) {
  const [query, setQuery] = useState('');
  const debounced = useDebouncedValue(query.trim(), 300);
  const user = useAuthStore(state => state.user);
  const navigate = useNavigate();
  const container = useRef<HTMLDivElement>(null);
  const meConfig = useMeConfig();
  const apps = useVisibleApps();
  const can = (permission: string) => isOrgAdminUser(user) || user?.permissions.includes(permission);
  // A record source is searched only when its module is usable for this user (when the config is loaded) and they hold its permission.
  const moduleOn = (key: string) => !meConfig || Boolean(meConfig.modules[key]?.usable);
  const sources = [
    { path: '/products', module: 'products', permission: 'product:read', name: 'Product', label: 'description', code: 'productCode', icon: Package },
    { path: '/customers', module: 'customers', permission: 'shop:read', name: 'Customer', label: 'customerName', code: 'customerCode', icon: Users },
    { path: '/crm/leads', module: 'crm', permission: 'crm_lead:read', name: 'Lead', label: 'name', code: 'need', icon: Users },
    { path: '/crm/deals', module: 'crm', permission: 'crm_lead:read', name: 'Deal', label: 'title', code: '', icon: ReceiptText },
    { path: '/crm/people', module: 'crm', permission: 'crm_lead:read', name: 'Person', label: 'name', code: 'phone', icon: Users },
    { path: '/crm/organisations', module: 'crm', permission: 'crm_lead:read', name: 'Company', label: 'name', code: 'city', icon: Truck },
    { path: '/suppliers', module: 'suppliers', permission: 'supplier:read', name: 'Supplier', label: 'supplierName', code: 'supplierCode', icon: Truck },
    { path: '/invoices', module: 'invoices', permission: 'shop:read', name: 'Invoice', label: 'invoiceNumber', code: 'invoiceNumber', icon: ReceiptText, document: 'INVOICE' },
    { path: '/supplier-bills', module: 'supplier-bills', permission: 'shop:read', name: 'Supplier bill', label: 'billNumber', code: 'supplierInvoiceNumber', icon: Receipt, document: 'SUPPLIER_BILL' },
    { path: '/purchase-orders', module: 'purchase-orders', permission: 'purchase_order:read', name: 'Purchase order', label: 'poNumber', code: 'supplier', icon: ClipboardList, document: 'PURCHASE_ORDER' },
  ].filter(source => moduleOn(source.module) && can(source.permission));
  const recordQuery = useQuery({
    queryKey: ['global-search', user?.companyId, user?.id, user?.permissions.join(','), debounced],
    enabled: open && !!user && debounced.length >= 2,
    retry: false,
    staleTime: 15000,
    queryFn: async ({ signal }) => {
      const results = await Promise.allSettled(sources.map(async source => {
        const crm = source.module === 'crm';
        // Deals answer 403 where they are switched off: then there are none to find.
        const response = await api.get(source.path, { signal, params: crm ? { q: debounced, limit: 6, ...(/leads|deals/.test(source.path) ? { closed: 'true' } : {}) } : { search: debounced, ...(source.path === '/products' ? { page: 1, limit: 6 } : { take: 6 }) } })
          .catch(error => { if (crm && error?.response?.status === 403) return { data: [] }; throw error; });
        return rows(response.data).slice(0, 6).map(row => {
          const id = String(row.id ?? '');
          const label = String(row[source.label] ?? row.name ?? row[source.code] ?? 'Untitled record');
          const code = String(row[source.code] ?? '');
          // A document opens its own page when documentPath has one for the record; otherwise the list opens on the record.
          const docPath = 'document' in source ? documentPath(source.document, id) : null;
          // A lead and a deal have a page; people and companies are found in their list.
          const crmPath = /leads|deals/.test(source.path) ? `${source.path}/${id}` : `${source.path}?${new URLSearchParams({ q: label })}`;
          const path = crm ? crmPath : docPath && docPath !== source.path ? docPath : source.path + '?' + new URLSearchParams({ search: code || label, record: id });
          return { id, label, code, kind: source.name, path, icon: source.icon } satisfies SearchRecord;
        }).filter(row => row.id);
      }));
      return { records: results.flatMap(result => result.status === 'fulfilled' ? result.value : []), failed: results.filter(result => result.status === 'rejected').length };
    },
  });
  const commands = filterNavCommands(buildNavCommands(apps), query).slice(0, query.trim() ? 8 : 5);
  const records = debounced.length >= 2 ? recordQuery.data?.records ?? [] : [];
  function go(path: string) { close(); navigate(path); }
  function keyboard(event: React.KeyboardEvent) {
    if (!['ArrowDown', 'ArrowUp'].includes(event.key)) return;
    const buttons = Array.from(container.current?.querySelectorAll<HTMLButtonElement>('[data-search-result]') ?? []);
    if (!buttons.length) return;
    event.preventDefault();
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    const next = event.key === 'ArrowDown' ? Math.min(index + 1, buttons.length - 1) : Math.max(index - 1, 0);
    buttons[next]?.focus();
  }
  return <div ref={container} onKeyDown={keyboard}>
    <DialogTitle className="sr-only">Search your workspace</DialogTitle>
    <DialogDescription className="sr-only">Search products, customers, suppliers, invoices, bills, purchase orders, pages and actions. Use arrow keys to move between results.</DialogDescription>
    <div className="erp-search-input"><Search size={21} /><input autoFocus aria-label="Search records and pages" placeholder="Search products, contacts, invoices, pages…" value={query} onChange={event => setQuery(event.target.value)} /><kbd>esc</kbd></div>
    <div className="erp-search-results">
      {debounced.length >= 2 && <section aria-label="Record results"><h3>Records {recordQuery.isFetching && <span role="status">· Searching…</span>}</h3>
        {recordQuery.data?.failed ? <p className="erp-search-message"><AlertCircle size={15} />Some records could not be searched. Try again in a moment.</p> : null}
        {records.map(record => <button type="button" data-search-result key={record.kind + record.id} onClick={() => go(record.path)}><record.icon size={18} /><span><strong>{record.label}</strong><small>{record.kind}{record.code ? ' · ' + record.code : ''}</small></span><ArrowRight size={15} /></button>)}
        {!recordQuery.isFetching && !recordQuery.isError && !recordQuery.data?.failed && records.length === 0 && <p className="erp-search-message">No matching records in the modules you can access.</p>}
      </section>}
      <section aria-label="Page results"><h3>{query.trim() ? 'Pages & actions' : 'Quick access'}</h3>
        {commands.map(command => <button type="button" data-search-result key={command.id} onClick={() => go(command.path)}><command.icon size={18} /><span><strong>{command.label}</strong><small>{command.section === 'Actions' || command.section === 'General' ? command.hint : command.section}</small></span><ArrowRight size={15} /></button>)}
        {!commands.length && <p className="erp-search-message">No matching pages. Try “products”, “sales” or “settings”.</p>}
      </section>
    </div>
    <footer className="erp-search-footer"><span>↑ ↓ to navigate · Enter to open</span><span>{debounced.length < 2 ? 'Type 2 characters to search records' : 'Results respect your access permissions'}</span></footer>
  </div>;
}
