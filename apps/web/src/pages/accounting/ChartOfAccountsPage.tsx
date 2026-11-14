import { useMemo } from 'react';
import { PageHeader } from '@/components/shared/page-header';
import { chartTree, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import { cn } from '@/lib/cn';

const ROOT_LABEL = { ASSET: 'Asset', LIABILITY: 'Liability', EQUITY: 'Equity', INCOME: 'Income', EXPENSE: 'Expense' } as const;

function typeLabel(accountType: string | null): string {
  if (!accountType) return '';
  return accountType.charAt(0) + accountType.slice(1).toLowerCase().replace(/_/g, ' ');
}

/** The chart of accounts as a tree: groups in bold, accounts indented under them. */
export function ChartOfAccountsPage() {
  const { data: accounts, isLoading, isError } = useGlAccounts();
  const rows = useMemo(() => chartTree(accounts ?? []), [accounts]);

  return (
    <div>
      <PageHeader title="Chart of accounts" description="Groups hold accounts; postings go to accounts, never to groups" />
      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the chart of accounts.
        </p>
      ) : isLoading ? (
        <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading chart of accounts" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">The books are not set up yet, so there is no chart of accounts.</p>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Code</th>
                <th className="px-4 py-2 font-medium">Account</th>
                <th className="px-4 py-2 font-medium">Type</th>
                <th className="px-4 py-2 font-medium">Root</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ account, depth }) => (
                <tr key={account.id} className={cn('border-b border-border/60 last:border-0', !account.isActive && 'opacity-50')}>
                  <td className="px-4 py-1.5 font-mono text-xs text-muted-foreground">{account.code}</td>
                  <td className="px-4 py-1.5" style={{ paddingLeft: `${1 + depth * 1.25}rem` }}>
                    <span className={cn(account.isGroup && 'font-semibold')}>{account.name}</span>
                    {account.isFrozen ? <span className="ml-2 rounded bg-muted px-1.5 text-xs text-muted-foreground">Frozen</span> : null}
                    {!account.isActive ? <span className="ml-2 rounded bg-muted px-1.5 text-xs text-muted-foreground">Inactive</span> : null}
                  </td>
                  <td className="px-4 py-1.5 text-muted-foreground">{account.isGroup ? 'Group' : typeLabel(account.accountType)}</td>
                  <td className="px-4 py-1.5 text-muted-foreground">{ROOT_LABEL[account.rootType]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export default ChartOfAccountsPage;
