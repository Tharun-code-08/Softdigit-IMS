import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Search, X } from '@/components/ui/icons';
import { TabsList, TabsTrigger } from '@/components/ui/tabs';
import { cn } from '@/lib/cn';
import { REPORT_CATALOG, REPORT_GROUPS, matchesReportSearch, type ReportTab } from './report-catalog';

/**
 * The list of reports, grouped by job: a column beside the report on wide screens and a
 * scrolling strip above it on narrow ones. A search box narrows the list by name or purpose.
 */
export function ReportsNavigator({ activeTab }: { activeTab: ReportTab }) {
  const [query, setQuery] = useState('');
  const groups = REPORT_GROUPS.map((group) => ({
    ...group,
    tabs: group.tabs.filter((tab) => matchesReportSearch(tab, query)),
  })).filter((group) => group.tabs.length > 0 || (!query && group.links?.length));

  return (
    <nav aria-label="Reports" className="space-y-2 lg:sticky lg:top-4">
      <div className="relative">
        <Search className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Find a report"
          aria-label="Find a report"
          className="h-9 w-full rounded-lg border border-border bg-card pl-8 pr-8 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-search-cancel-button]:hidden"
        />
        {query && (
          <button
            type="button"
            onClick={() => setQuery('')}
            aria-label="Clear search"
            className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        )}
      </div>

      <TabsList
        aria-orientation="vertical"
        className="flex w-full flex-row flex-nowrap items-stretch gap-4 overflow-x-auto rounded-xl border border-border bg-card p-2 [scrollbar-width:thin] lg:max-h-[calc(100vh-7rem)] lg:flex-col lg:gap-3 lg:overflow-y-auto lg:overflow-x-hidden"
      >
        {groups.length === 0 && (
          <p className="px-2 py-3 text-sm text-muted-foreground">No report matches “{query}”.</p>
        )}
        {groups.map((group) => (
          <div key={group.label} role="presentation" className="min-w-max lg:min-w-0">
            <p className="px-2 pb-1 pt-1 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">{group.label}</p>
            <div className="flex gap-0.5 lg:flex-col">
              {group.tabs.map((tab) => {
                const info = REPORT_CATALOG[tab];
                const Icon = info.icon;
                return (
                  <TabsTrigger
                    key={tab}
                    value={tab}
                    title={info.description}
                    className={cn(
                      'h-9 shrink-0 justify-start gap-2.5 rounded-lg px-2.5 py-0 text-[13px] font-medium lg:w-full',
                      'data-[state=active]:bg-primary/10 data-[state=active]:text-primary',
                    )}
                  >
                    <Icon className={cn('h-4 w-4 shrink-0', tab === activeTab ? 'text-primary' : 'text-muted-foreground')} aria-hidden="true" />
                    <span className="truncate">{info.label}</span>
                  </TabsTrigger>
                );
              })}
              {!query && group.links?.map((link) => (
                <Link
                  key={link.to}
                  to={link.to}
                  className="inline-flex h-9 shrink-0 items-center gap-2.5 rounded-lg px-2.5 text-[13px] text-primary hover:bg-muted lg:w-full"
                >
                  <ArrowUpRight className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{link.label}</span>
                </Link>
              ))}
            </div>
          </div>
        ))}
      </TabsList>
    </nav>
  );
}
