import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import {
  getActionCenter,
  getCategoryIcon,
  getCategoryLabel,
  getPriorityIcon,
  type Action,
} from '@/api/reports';
import { Button } from '@/components/ui/button';
import { CheckCircle2, ChevronDown } from '@/components/ui/icons';
import { Skeleton } from '@/components/ui/skeleton';
import ErrorView from '@/components/Error';
import { useModuleUsable } from '@/hooks/use-module-config';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format-money';

type Props = {
  shopId?: string;
  /** Opens another tab of the Reports page (the report an action comes from). */
  onOpenReport?: (tab: string) => void;
};

type Priority = Action['priority'];

const PRIORITY_SECTIONS: ReadonlyArray<{ priority: Priority; title: string; hint: string; tone: string }> = [
  { priority: 'CRITICAL', title: 'Critical', hint: 'Act today', tone: 'border-l-red-500 text-red-600 dark:text-red-400' },
  { priority: 'HIGH', title: 'High', hint: 'This week', tone: 'border-l-orange-500 text-orange-600 dark:text-orange-400' },
  { priority: 'MEDIUM', title: 'Medium', hint: 'When you can', tone: 'border-l-yellow-500 text-yellow-600 dark:text-yellow-400' },
];

/** Where each action's source report lives: a tab of this page, or its own page. */
const SOURCE_TARGETS: Record<string, { tab?: string; to?: string; label: string }> = {
  'dead-stock': { tab: 'dead-stock', label: 'Open Dead Stock' },
  'reorder-intelligence': { tab: 'reorder-intelligence', label: 'Open Reorder Intelligence' },
  'product-profitability': { tab: 'product-profitability', label: 'Open Profitability' },
  'customer-aging': { to: '/aging', label: 'Open Customer Aging' },
};

const MONEY_KEY = /amount|value|profit|price/i;
const HIDDEN_KEY = /id$/i;

function detailLabel(key: string): string {
  return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

function detailValue(key: string, value: unknown): string {
  if (typeof value === 'number') return MONEY_KEY.test(key) ? formatMoney(value) : value.toLocaleString('en-IN');
  return String(value ?? '—');
}

function ActionItem({ action, tone, onOpenReport }: { action: Action; tone: string; onOpenReport?: (tab: string) => void }) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const usable = useModuleUsable();
  const target = SOURCE_TARGETS[action.reportSource];
  const details = Object.entries(action.details ?? {}).filter(([key]) => !HIDDEN_KEY.test(key));
  const detailsId = `action-details-${action.id}`;

  return (
    <li className={cn('rounded-lg border border-border border-l-4 bg-card', tone.split(' ')[0])}>
      <div className="flex flex-col gap-3 p-3 sm:flex-row sm:items-start">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className={cn('shrink-0', tone.split(' ').slice(1).join(' '))} aria-hidden>{getPriorityIcon(action.priority)}</span>
            <p className="font-medium text-foreground">{action.title}</p>
            <span className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">
              {getCategoryIcon(action.category)} {getCategoryLabel(action.category)}
            </span>
          </div>
          <p className="text-sm text-muted-foreground">{action.description}</p>
          <p className="text-sm text-foreground">
            <span className="font-medium">Suggested: </span>{action.suggestedAction}
            {action.estimatedImpact && <span className="text-muted-foreground"> · {action.estimatedImpact}</span>}
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {action.category === 'procurement' && usable('/purchase-orders') && (
            <Button size="sm" onClick={() => navigate('/purchase-orders/new')}>Create purchase order</Button>
          )}
          {target?.tab && onOpenReport && (
            <Button size="sm" variant={action.category === 'procurement' ? 'outline' : 'default'} onClick={() => onOpenReport(target.tab!)}>
              {target.label}
            </Button>
          )}
          {target?.to && (
            <Button size="sm" asChild>
              <Link to={target.to}>{target.label}</Link>
            </Button>
          )}
          {details.length > 0 && (
            <Button size="sm" variant="ghost" aria-expanded={open} aria-controls={detailsId} onClick={() => setOpen((v) => !v)}>
              Details
              <ChevronDown className={cn('ml-1 h-3.5 w-3.5 transition-transform', open && 'rotate-180')} aria-hidden />
            </Button>
          )}
        </div>
      </div>
      {open && details.length > 0 && (
        <dl id={detailsId} className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-border px-3 py-2 text-xs sm:grid-cols-3 lg:grid-cols-5">
          {details.map(([key, value]) => (
            <div key={key} className="min-w-0">
              <dt className="text-muted-foreground">{detailLabel(key)}</dt>
              <dd className="truncate font-medium tabular-nums text-foreground">{detailValue(key, value)}</dd>
            </div>
          ))}
        </dl>
      )}
    </li>
  );
}

/**
 * The Action Center: what needs doing, grouped by priority. Each item says what to do and
 * links to the report it comes from (or straight to a new purchase order for reorders).
 */
export default function ActionCenterReport({ shopId, onOpenReport }: Props) {
  const query = useQuery({
    queryKey: ['reports', 'action-center', shopId ?? null],
    queryFn: () => getActionCenter({ shopId }),
    // Keep the list while another store's actions load, so the page doesn't collapse.
    placeholderData: keepPreviousData,
  });
  const data = query.data;

  if (query.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-16 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }
  if (query.isError) {
    return <ErrorView message={query.error instanceof Error ? query.error.message : 'Failed to fetch action center'} />;
  }
  if (!data) return <ErrorView message="No data available" />;

  const actions = data.actions ?? [];
  const categories = Array.from(new Set(actions.map((a) => a.category)));

  return (
    <div className={cn('space-y-4 transition-opacity', query.isPlaceholderData && 'opacity-60')}>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-foreground">Action Center</h2>
          <p className="text-sm text-muted-foreground">What needs your attention, most urgent first.</p>
        </div>
        <p className="text-xs text-muted-foreground">Updated {new Date(data.generatedAt).toLocaleTimeString()}</p>
      </div>

      <div className="flex flex-wrap items-stretch overflow-hidden rounded-[10px] border border-border bg-card text-sm">
        {PRIORITY_SECTIONS.filter((s) => s.priority !== 'MEDIUM' || data.actionsSummary.medium > 0).map((section) => (
          <div key={section.priority} className="min-w-[8rem] flex-1 border-r border-border px-4 py-3">
            <p className="text-xs text-muted-foreground">{section.title} · {section.hint}</p>
            <p className={cn('text-2xl font-semibold tabular-nums', section.tone.split(' ').slice(1).join(' '))}>
              {data.actionsSummary[section.priority.toLowerCase() as 'critical' | 'high' | 'medium']}
            </p>
          </div>
        ))}
        <div className="min-w-[12rem] flex-[2] px-4 py-3">
          <p className="text-xs text-muted-foreground">By area</p>
          <div className="mt-1 flex flex-wrap gap-1.5">
            {categories.length === 0 ? <span className="text-muted-foreground">—</span> : categories.map((category) => (
              <span key={category} className="inline-flex items-center gap-1 rounded-full bg-muted px-2 py-0.5 text-xs text-foreground">
                {getCategoryIcon(category)} {getCategoryLabel(category)} · {actions.filter((a) => a.category === category).length}
              </span>
            ))}
          </div>
        </div>
      </div>

      {actions.length === 0 ? (
        <div className="flex items-center gap-3 rounded-[10px] border border-border bg-card px-4 py-6">
          <CheckCircle2 className="h-6 w-6 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden />
          <div>
            <p className="font-medium text-foreground">All clear</p>
            <p className="text-sm text-muted-foreground">No urgent actions right now.</p>
          </div>
        </div>
      ) : (
        PRIORITY_SECTIONS.map((section) => {
          const items = actions.filter((a) => a.priority === section.priority);
          if (items.length === 0) return null;
          return (
            <section key={section.priority} aria-label={`${section.title} actions`} className="space-y-2">
              <h3 className="flex items-baseline gap-2 text-sm font-semibold text-foreground">
                {section.title}
                <span className="text-xs font-normal text-muted-foreground">{section.hint} · {items.length}</span>
              </h3>
              <ul className="space-y-2">
                {items.map((action) => <ActionItem key={action.id} action={action} tone={section.tone} onOpenReport={onOpenReport} />)}
              </ul>
            </section>
          );
        })
      )}
    </div>
  );
}
