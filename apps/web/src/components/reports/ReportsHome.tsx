import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, ChevronRight, Lock, Search, X } from '@/components/ui/icons';
import { useVisibleApps } from '@/lib/apps/use-active-app';
import { REPORT_CATALOG, REPORT_GROUPS, matchesPageSearch, matchesReportSearch, reportPageCards, type ReportTab } from './report-catalog';

const CARD = 'group flex items-start gap-3 rounded-xl border border-border bg-card p-4 text-left transition hover:border-primary/40 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring';

/**
 * The Reports landing page: every report as a card with one line on what it answers,
 * grouped by area (Overview, Sales, Stock, Buying, Accounts, Tax). A report of this page
 * opens here; a report with a page of its own (the books' statements in Accounting, the
 * GST and TDS returns in Compliance) opens that page, and shows only when that page does.
 */
export function ReportsHome({ onOpen }: { onOpen: (tab: ReportTab) => void }) {
  const [query, setQuery] = useState('');
  const apps = useVisibleApps();
  const groups = REPORT_GROUPS.map((group) => ({
    label: group.label,
    tabs: group.tabs.filter((tab) => matchesReportSearch(tab, query)),
    pages: reportPageCards(group.pages, apps).filter((card) => matchesPageSearch(card, group.label, query)),
  })).filter((group) => group.tabs.length + group.pages.length > 0);

  return (
    <div className="space-y-6">
      <div className="relative max-w-md">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search reports, e.g. low stock or sales"
          aria-label="Search reports"
          className="h-10 w-full rounded-lg border border-border bg-card pl-9 pr-9 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        )}
      </div>

      {groups.length === 0 && (
        <p className="rounded-xl border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
          No report matches “{query}”.
        </p>
      )}

      {groups.map((group) => (
        <section key={group.label} aria-labelledby={`reports-group-${group.label}`}>
          <h2 id={`reports-group-${group.label}`} className="mb-2.5 text-sm font-semibold text-foreground">{group.label}</h2>
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
            {group.tabs.map((tab) => {
              const info = REPORT_CATALOG[tab];
              const Icon = info.icon;
              return (
                <button key={tab} type="button" onClick={() => onOpen(tab)} className={CARD}>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{info.label}</span>
                    <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{info.description}</span>
                  </span>
                  <ChevronRight className="mt-2.5 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:translate-x-0.5 group-hover:text-primary" aria-hidden="true" />
                </button>
              );
            })}
            {group.pages.map((card) => {
              const Icon = card.icon;
              return (
                <Link key={card.id} to={card.to} className={CARD} data-report-page={card.id} title={card.locked ? 'Not in your plan' : undefined}>
                  <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary" aria-hidden="true">
                    <Icon className="h-5 w-5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-medium text-foreground">{card.label}</span>
                    <span className="mt-0.5 block text-sm leading-snug text-muted-foreground">{card.description}</span>
                    {card.app && <span className="mt-1 block text-xs text-muted-foreground">Opens in {card.app}</span>}
                  </span>
                  {card.locked
                    ? <span className="mt-2.5 shrink-0 text-muted-foreground"><Lock className="h-4 w-4" /><span className="sr-only">Not in your plan</span></span>
                    : <ArrowUpRight className="mt-2.5 h-4 w-4 shrink-0 text-muted-foreground transition group-hover:text-primary" />}
                </Link>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
