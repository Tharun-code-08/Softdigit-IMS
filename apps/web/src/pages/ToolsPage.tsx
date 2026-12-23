import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Input } from '@/components/ui/input';
import { ArrowRight, Lock, Search } from '@/components/ui/icons';
import { menuIcons } from '@/config/iconMap';
import { useMeConfig } from '@/hooks/use-me-config';
import { useVisibleApps } from '@/lib/apps/use-active-app';
import type { ResolvedApp } from '@/lib/apps/types';
import { isNavGroupId, resolveGroup, type NavGroupId } from '@/lib/simple-navigation';
import { useAuthStore } from '@/store/authStore';

/** Old `?section=` links (bookmarks) → the app section they meant. */
const LEGACY_SECTIONS: Record<string, { app: string; section: string }> = {
  review: { app: 'inventory', section: 'reports' },
  extensions: { app: 'inventory', section: 'extensions' },
};

export function ToolsPage() {
  const [params] = useSearchParams();
  const section = params.get('section');
  if (isNavGroupId(section)) return <GroupTools key={section} groupId={section} />;
  return <ToolsContent key={`${params.get('app') ?? ''}:${section ?? 'all'}`} />;
}

/**
 * A sidebar group's landing page (`/tools?section=buying` …): every task of the group
 * as a card, with a search. The same pages show as tabs on each page of the group.
 */
function GroupTools({ groupId }: { groupId: NavGroupId }) {
  const [query, setQuery] = useState('');
  const user = useAuthStore(s => s.user);
  const meConfig = useMeConfig();
  const group = resolveGroup(groupId, user, meConfig);
  const search = query.trim().toLowerCase();
  const entries = (group?.entries ?? []).filter(entry => !search || `${entry.label} ${entry.hint}`.toLowerCase().includes(search));
  const title = group?.title ?? 'Tools';

  return <AppLayout active={title}>
    <div className="simple-tools-page">
      <PageHeader title={title} description={group?.description ?? 'You do not have access to any task in this area.'} showBreadcrumbs={false} />
      <label className="tool-search"><Search size={18} /><span className="sr-only">Find a task in {title}</span><Input placeholder="Find a task…" value={query} onChange={e => setQuery(e.target.value)} /></label>
      <Link className="max-md:inline-flex max-md:min-h-10 max-md:items-center text-sm text-primary underline underline-offset-4" to="/tools">See all tools</Link>
      {entries.length > 0 && <div className="tool-directory"><section aria-label={title}>
        <div className="tool-list">{entries.map(entry => {
          const Icon = entry.icon;
          return <Link key={entry.id} to={entry.path} className="tool-link" data-tool-id={entry.id}>
            <span className="tool-icon"><Icon size={20} /></span><span><strong>{entry.label}</strong><small>{entry.locked ? 'Not in your plan' : entry.hint}</small></span>{entry.locked ? <Lock size={15} /> : <ArrowRight size={17} />}
          </Link>;
        })}</div>
      </section></div>}
      {group && !entries.length && <div className="context-panel"><h2>No matching tasks</h2><p>Try a different word or clear your search.</p><button type="button" className="mt-3 text-sm text-primary underline" onClick={() => setQuery('')}>Clear search</button></div>}
    </div>
  </AppLayout>;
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
      {(appFilter || sectionFilter) && <Link className="max-md:inline-flex max-md:min-h-10 max-md:items-center text-sm text-primary underline underline-offset-4" to="/tools">See all tools</Link>}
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
