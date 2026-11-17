import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Input } from '@/components/ui/input';
import { ArrowRight, Lock, Search } from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import { useVisibleApps } from '@/lib/apps/use-active-app';
import type { ResolvedApp } from '@/lib/apps/types';

/** Old `?section=` links (sidebar, launcher, bookmarks) → the app section they meant. */
const LEGACY_SECTIONS: Record<string, { app: string; section: string }> = {
  stock: { app: 'inventory', section: 'stock' },
  buying: { app: 'inventory', section: 'buying' },
  selling: { app: 'inventory', section: 'selling' },
  people: { app: 'inventory', section: 'parties' },
  review: { app: 'inventory', section: 'reports' },
  extensions: { app: 'inventory', section: 'extensions' },
};

export function ToolsPage() {
  const [params] = useSearchParams();
  return <ToolsContent key={`${params.get('app') ?? ''}:${params.get('section') ?? 'all'}`} />;
}

/**
 * More tools: every page this user can open, by app and section (apps plan S3), with a
 * search. `?app=accounting` shows one app; `?section=buying` (old links) one section.
 */
function ToolsContent() {
  const [params] = useSearchParams();
  const [query, setQuery] = useState('');
  const apps = useVisibleApps();
  const legacy = LEGACY_SECTIONS[params.get('section') ?? ''];
  const appFilter = legacy?.app ?? params.get('app');
  const sectionFilter = legacy?.section ?? null;
  const search = query.trim().toLowerCase();

  const shown: ResolvedApp[] = apps
    .filter(app => !appFilter || app.id === appFilter)
    .map(app => ({
      ...app,
      sections: app.sections
        .filter(section => !sectionFilter || section.id === sectionFilter)
        .map(section => ({
          ...section,
          links: section.links.filter(link => !search || `${link.label} ${link.hint} ${(link.keywords ?? []).join(' ')} ${section.title} ${app.title}`.toLowerCase().includes(search)),
        }))
        .filter(section => section.links.length),
    }))
    .filter(app => app.sections.length);

  const single = sectionFilter ? shown[0]?.sections[0] : null;
  const singleApp = appFilter && !sectionFilter ? shown[0] : null;
  const title = single?.title ?? singleApp?.title ?? 'What would you like to do?';
  const description = single ? `${shown[0].title} · choose a task below.` : singleApp?.description ?? 'Choose a task below. Each tool tells you what it does.';

  return <AppLayout active={title}>
    <div className="simple-tools-page">
      <PageHeader title={title} description={description} showBreadcrumbs={false} />
      <label className="tool-search"><Search size={18} /><span className="sr-only">Find a tool</span><Input placeholder="Find a task, like payments or labels…" value={query} onChange={e => setQuery(e.target.value)} /></label>
      {(appFilter || sectionFilter) && <Link className="text-sm text-primary underline underline-offset-4" to="/tools">See all tools</Link>}
      <div className="tool-directory">{shown.map(app => app.sections.map(section => <section key={`${app.id}:${section.id}`} aria-label={`${app.title} · ${section.title}`}>
        {!single && <div className="tool-group-heading"><h2>{app.title} · {section.title}</h2></div>}
        <div className="tool-list">{section.links.map(link => {
          const Icon = menuIcons[section.icon];
          return <Link key={link.id} to={link.path} className="tool-link">
            <span className="tool-icon"><Icon size={20} /></span><span><strong>{link.label}</strong><small>{link.locked ? 'Not in your plan' : link.hint}</small></span>{link.locked ? <Lock size={15} /> : <ArrowRight size={17} />}
          </Link>;
        })}</div>
      </section>))}</div>
      {!shown.length && <div className="context-panel"><h2>No matching tools</h2><p>Try a different word or clear your search.</p><button className="mt-3 text-sm text-primary underline" onClick={() => setQuery('')}>Clear search</button></div>}
    </div>
  </AppLayout>;
}
