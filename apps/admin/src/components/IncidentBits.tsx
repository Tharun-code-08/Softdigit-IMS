import { useQuery } from '@tanstack/react-query';
import { useState, type ReactNode } from 'react';
import { buttonClass } from '@/components/ui/button';
import { SearchInput, useDebouncedValue } from '@/components/ui/SearchInput';
import { SERVICES, SERVICE_LABEL, type ScopeFields } from '@/lib/incidents-api';
import { platformApi } from '@/lib/platform-api';

export const field = 'w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 text-sm';
export const labelText = 'block text-xs font-medium text-slate-600';

export function Field({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className={labelText}>{label}</span>
      {children}
      {hint && <span className="block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

/** Scope as the form keeps it: the chosen workspaces carry their names for display. */
export type ScopeDraft = { services: string[]; scope: 'ALL' | 'TENANTS'; companies: { id: string; name: string }[] };

export function scopeBody(d: ScopeDraft): ScopeFields {
  return { services: d.services, scope: d.scope, ...(d.scope === 'TENANTS' ? { companyIds: d.companies.map((c) => c.id) } : {}) };
}

export function scopeValid(d: ScopeDraft) {
  return d.services.length > 0 && (d.scope === 'ALL' || d.companies.length > 0);
}

/** Affected services and workspaces: all of them, or the ones chosen by search. */
export function ScopePicker({ value, onChange }: { value: ScopeDraft; onChange: (next: ScopeDraft) => void }) {
  const [search, setSearch] = useState('');
  const q = useDebouncedValue(search.trim());
  const tenants = useQuery({ queryKey: ['scope-tenants', q], queryFn: () => platformApi.listTenants({ search: q, take: 8 }), enabled: value.scope === 'TENANTS' && q.length >= 2 });
  const toggle = (s: string) => onChange({ ...value, services: value.services.includes(s) ? value.services.filter((x) => x !== s) : [...value.services, s] });
  return (
    <div className="space-y-3">
      <fieldset>
        <legend className={labelText}>Affected services</legend>
        <div className="mt-1 flex flex-wrap gap-1">
          {SERVICES.map((s) => (
            <label key={s} className={`cursor-pointer rounded-full px-2 py-0.5 text-xs ring-1 ${value.services.includes(s) ? 'bg-primary text-primary-foreground ring-primary' : 'bg-white text-slate-700 ring-slate-300'}`}>
              <input type="checkbox" className="sr-only" checked={value.services.includes(s)} onChange={() => toggle(s)} />
              {SERVICE_LABEL[s]}
            </label>
          ))}
        </div>
      </fieldset>
      <fieldset>
        <legend className={labelText}>Affected workspaces</legend>
        <div className="mt-1 flex gap-4 text-sm">
          <label className="flex items-center gap-1">
            <input type="radio" name="scope" checked={value.scope === 'ALL'} onChange={() => onChange({ ...value, scope: 'ALL' })} /> All workspaces
          </label>
          <label className="flex items-center gap-1">
            <input type="radio" name="scope" checked={value.scope === 'TENANTS'} onChange={() => onChange({ ...value, scope: 'TENANTS' })} /> Chosen workspaces
          </label>
        </div>
      </fieldset>
      {value.scope === 'TENANTS' && (
        <div className="space-y-2">
          <SearchInput label="Find a workspace" placeholder="Name or code, at least 2 letters" value={search} onChange={setSearch} />
          {tenants.data && (
            <ul className="max-h-36 overflow-y-auto rounded-md border border-slate-200 text-sm">
              {tenants.data.items.length === 0 && <li className="px-2 py-1 text-slate-500">No workspace matches.</li>}
              {tenants.data.items.map((t) => (
                <li key={t.id} className="flex items-center justify-between gap-2 px-2 py-1">
                  <span>
                    {t.companyName} <span className="font-mono text-xs text-slate-500">{t.companyCode}</span>
                  </span>
                  <button
                    type="button"
                    className={buttonClass('ghost', 'sm')}
                    disabled={value.companies.some((c) => c.id === t.id)}
                    onClick={() => onChange({ ...value, companies: [...value.companies, { id: t.id, name: t.companyName }] })}
                  >
                    Add
                  </button>
                </li>
              ))}
            </ul>
          )}
          <ul className="flex flex-wrap gap-1" aria-label="Chosen workspaces">
            {value.companies.length === 0 && <li className="text-xs text-amber-800">Choose at least one workspace.</li>}
            {value.companies.map((c) => (
              <li key={c.id} className="flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-xs">
                {c.name}
                <button type="button" aria-label={`Remove ${c.name}`} className="text-slate-500 hover:text-slate-900" onClick={() => onChange({ ...value, companies: value.companies.filter((x) => x.id !== c.id) })}>
                  ×
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

/** "Database, API" for a list of service keys. */
export const serviceNames = (services: string[]) => services.map((s) => SERVICE_LABEL[s] ?? s).join(', ') || 'none';
