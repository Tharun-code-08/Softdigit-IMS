import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type GlAccount, useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import type { Periodicity } from '@/hooks/accounting/use-financial-statements';
import {
  BASIS_LABEL,
  blankRow,
  downloadStatementCsv,
  ROW_KIND_LABEL,
  type StatementBasis,
  type StatementRow,
  type StatementRowKind,
  type StatementTemplate,
  statementValue,
  useAddSampleStatement,
  useDeleteStatementTemplate,
  useSaveStatementTemplate,
  useStatementRun,
  useStatementTemplate,
  useStatementTemplates,
} from '@/hooks/accounting/use-statement-templates';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { humanizeEnum } from '@/lib/labels';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { journalSelectClass } from './JournalLinesEditor';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const caption = 'block text-xs font-medium text-muted-foreground';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const failed = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

const ACCOUNT_TYPES = ['BANK', 'CASH', 'RECEIVABLE', 'PAYABLE', 'STOCK', 'TAX', 'FIXED_ASSET', 'ACCUMULATED_DEPRECIATION', 'COST_OF_GOODS_SOLD', 'INCOME_ACCOUNT', 'EXPENSE_ACCOUNT', 'EQUITY', 'DEPRECIATION', 'ROUND_OFF', 'STOCK_ADJUSTMENT', 'CHARGEABLE', 'TEMPORARY'];
const typeLabel = (t: string) => humanizeEnum(t);
const PERIODS: { value: Periodicity; label: string }[] = [
  { value: 'YEARLY', label: 'One column' },
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'QUARTERLY', label: 'Quarterly' },
  { value: 'HALF_YEARLY', label: 'Half-yearly' },
];

/**
 * Custom financial statements (accounting roadmap 8.1c): statements laid out row by row (headings, sums of chosen
 * accounts, groups or account types, formulas over other rows) and run over any range from the books.
 */
export function CustomStatementsPage() {
  const canDesign = hasPermission(useAuthStore((s) => s.user), 'accounting:report');
  const { data: templates = [], isLoading, isError } = useStatementTemplates();
  const sample = useAddSampleStatement();
  const remove = useDeleteStatementTemplate();
  const [selected, setSelected] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | 'new' | null>(null);
  const current = selected ?? templates[0]?.id ?? null;

  const onSample = () =>
    sample.mutate(undefined, {
      onSuccess: (made) => {
        toast.success(`${made.name} added`);
        setSelected(made.id);
      },
      onError: failed('Could not add the sample'),
    });

  return (
    <div className="space-y-6">
      <PageHeader title="Custom statements" description="Statements laid out row by row: account sums and formulas, run over any range">
        {canDesign ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={onSample} disabled={sample.isPending}>
              Add the sample profit and loss
            </Button>
            <Button onClick={() => setEditing('new')}>New statement</Button>
          </div>
        ) : null}
      </PageHeader>

      {editing ? (
        <EditorLoader
          id={editing === 'new' ? null : editing}
          onDone={(savedId) => {
            setEditing(null);
            if (savedId) setSelected(savedId);
          }}
        />
      ) : null}

      <section className={section} aria-labelledby="statements-heading">
        <h2 id="statements-heading" className="font-semibold">
          Statements
        </h2>
        {isError ? (
          <p role="alert" className="text-sm text-destructive">
            Could not load the statements.
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Loading…</p>
        ) : templates.length ? (
          <div className="flex flex-wrap gap-2" role="tablist" aria-label="Statement">
            {templates.map((t) => (
              <Button key={t.id} size="sm" role="tab" aria-selected={current === t.id} variant={current === t.id ? 'default' : 'outline'} onClick={() => setSelected(t.id)}>
                {t.name}
              </Button>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">No statements yet. Add the sample to start from, or lay out one of your own.</p>
        )}
        {current && canDesign ? (
          <div className="flex gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(current)}>
              Edit this statement
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(current, {
                  onSuccess: () => {
                    toast.success('Statement deleted');
                    setSelected(null);
                  },
                  onError: failed('Could not delete it'),
                })
              }
            >
              Delete
            </Button>
          </div>
        ) : null}
      </section>

      {current ? <RunView id={current} /> : null}
    </div>
  );
}

function RunView({ id }: { id: string }) {
  const { data: shops = [] } = useShops();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [periodicity, setPeriodicity] = useState<Periodicity>('YEARLY');
  const [shopId, setShopId] = useState('');
  const query = { from: from || undefined, to: to || undefined, periodicity, shopId: shopId || undefined };
  const { data, isLoading, isError, error } = useStatementRun(id, query);
  const [busy, setBusy] = useState(false);
  const onCsv = async () => {
    if (!data) return;
    setBusy(true);
    try {
      await downloadStatementCsv(id, query, `${data.template.name}.csv`);
    } catch (e) {
      failed('Could not download the statement')(e);
    } finally {
      setBusy(false);
    }
  };
  return (
    <section className={section} aria-labelledby="run-heading">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="run-heading" className="font-semibold">
            {data?.template.name ?? 'Statement'}
          </h2>
          <p className="text-xs text-muted-foreground">{data ? `${BASIS_LABEL[data.template.basis]}${data.template.description ? ` · ${data.template.description}` : ''}` : ''}</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className={caption}>From</span>
            <Input aria-label="From" type="date" className="w-40" value={from} onChange={(e) => setFrom(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>To</span>
            <Input aria-label="To" type="date" className="w-40" value={to} onChange={(e) => setTo(e.target.value)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Columns</span>
            <select aria-label="Columns" className={cn(journalSelectClass, 'w-36')} value={periodicity} onChange={(e) => setPeriodicity(e.target.value as Periodicity)}>
              {PERIODS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Shop</span>
            <select aria-label="Shop" className={cn(journalSelectClass, 'w-40')} value={shopId} onChange={(e) => setShopId(e.target.value)}>
              <option value="">Every shop</option>
              {shops.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.shopName}
                </option>
              ))}
            </select>
          </label>
          <Button size="sm" variant="outline" onClick={onCsv} disabled={!data || busy}>
            {busy ? 'Downloading…' : 'Download CSV'}
          </Button>
        </div>
      </div>
      {isError ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(error, 'Could not run the statement')}
        </p>
      ) : isLoading || !data ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm" data-testid="statement-table">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className={th}>Line</th>
                {data.columns.map((c) => (
                  <th key={c.from} className={cn(th, 'text-right')}>
                    {c.label}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.rows.map((r) => (
                <tr key={r.lineNo} className={cn('border-b border-border/60 last:border-0', (r.bold || r.kind === 'HEADING') && 'font-semibold', r.kind === 'HEADING' && 'text-muted-foreground')}>
                  <td className={td} style={{ paddingLeft: `${r.indent * 1.25}rem` }}>
                    {r.label}
                  </td>
                  {r.values.map((v, i) => (
                    <td key={i} className={cn(td, 'text-right tabular-nums', v !== null && Number(v) < 0 && 'text-destructive')}>
                      {r.kind === 'HEADING' ? '' : v === null ? '—' : statementValue(v, r.isPercent)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function EditorLoader({ id, onDone }: { id: string | null; onDone: (savedId?: string) => void }) {
  const { data, isLoading } = useStatementTemplate(id);
  const { data: accounts } = useGlAccounts();
  if ((id && (isLoading || !data)) || !accounts) return <p className="text-sm text-muted-foreground">Loading…</p>;
  return <Editor key={id ?? 'new'} template={id ? (data ?? null) : null} accounts={accounts} onDone={onDone} />;
}

function Editor({ template, accounts, onDone }: { template: StatementTemplate | null; accounts: GlAccount[]; onDone: (savedId?: string) => void }) {
  const save = useSaveStatementTemplate();
  const [name, setName] = useState(template?.name ?? '');
  const [description, setDescription] = useState(template?.description ?? '');
  const [basis, setBasis] = useState<StatementBasis>(template?.basis ?? 'PERIOD');
  const [rows, setRows] = useState<StatementRow[]>(() => template?.rows.map(({ lineNo: _lineNo, ...r }) => r) ?? [blankRow('HEADING'), blankRow('ACCOUNTS')]);
  const sorted = useMemo(() => [...accounts].sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })), [accounts]);
  const setRow = (i: number, patch: Partial<StatementRow>) => setRows(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));
  const move = (i: number, by: -1 | 1) => {
    const next = [...rows];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    setRows(next);
  };
  const problem = !name.trim() ? 'Give the statement a name.' : rows.some((r) => !r.label.trim()) ? 'Every row needs a label.' : null;

  const onSave = () =>
    save.mutate(
      {
        id: template?.id,
        input: {
          name: name.trim(),
          description: description.trim() || undefined,
          basis,
          rows: rows.map((r) => ({ ...r, code: r.code?.trim().toUpperCase() || null, formula: r.kind === 'FORMULA' ? r.formula?.trim() || null : null })),
        },
      },
      {
        onSuccess: (saved) => {
          toast.success(`${saved.name} saved`);
          onDone(saved.id);
        },
        onError: failed('Could not save the statement'),
      },
    );

  const title = template ? `Edit ${template.name}` : 'New statement';
  return (
    <section className={section} aria-label={title} data-testid="statement-editor">
      <h2 className="font-semibold">{title}</h2>
      <div className="grid gap-3 sm:grid-cols-4">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Statement name" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm sm:col-span-2">
          <span className={caption}>Description (optional)</span>
          <Input aria-label="Statement description" value={description} maxLength={500} onChange={(e) => setDescription(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Figures</span>
          <select aria-label="Figures" className={journalSelectClass} value={basis} onChange={(e) => setBasis(e.target.value as StatementBasis)}>
            {(Object.keys(BASIS_LABEL) as StatementBasis[]).map((b) => (
              <option key={b} value={b}>
                {BASIS_LABEL[b]}
              </option>
            ))}
          </select>
        </label>
      </div>
      <p className="text-xs text-muted-foreground">
        An accounts row adds up the accounts and groups chosen (a group counts everything under it) and every account of the types chosen. A formula uses other rows' codes with + − × ÷ and brackets, for example <code>GP / REV * 100</code>.
      </p>
      <div className="space-y-2" data-testid="statement-rows">
        {rows.map((row, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-border/60 p-2" data-testid={`row-${i + 1}`}>
            <div className="grid gap-2 sm:grid-cols-[8rem_1fr_7rem_auto]">
              <select aria-label={`Row ${i + 1} kind`} className={journalSelectClass} value={row.kind} onChange={(e) => setRow(i, { kind: e.target.value as StatementRowKind })}>
                {(Object.keys(ROW_KIND_LABEL) as StatementRowKind[]).map((k) => (
                  <option key={k} value={k}>
                    {ROW_KIND_LABEL[k]}
                  </option>
                ))}
              </select>
              <Input aria-label={`Row ${i + 1} label`} value={row.label} maxLength={120} placeholder="Label" onChange={(e) => setRow(i, { label: e.target.value })} />
              <Input aria-label={`Row ${i + 1} code`} value={row.code ?? ''} maxLength={20} placeholder="Code" disabled={row.kind === 'HEADING'} onChange={(e) => setRow(i, { code: e.target.value.toUpperCase() })} />
              <div className="flex gap-1">
                <Button size="sm" variant="ghost" aria-label={`Move row ${i + 1} up`} disabled={i === 0} onClick={() => move(i, -1)}>
                  ↑
                </Button>
                <Button size="sm" variant="ghost" aria-label={`Move row ${i + 1} down`} disabled={i === rows.length - 1} onClick={() => move(i, 1)}>
                  ↓
                </Button>
                <Button size="sm" variant="ghost" aria-label={`Remove row ${i + 1}`} disabled={rows.length === 1} onClick={() => setRows(rows.filter((_, j) => j !== i))}>
                  ✕
                </Button>
              </div>
            </div>
            {row.kind === 'ACCOUNTS' ? (
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1 text-sm">
                  <span className={caption}>Accounts and groups</span>
                  <select
                    multiple
                    size={4}
                    aria-label={`Row ${i + 1} accounts`}
                    className={cn(journalSelectClass, 'h-auto')}
                    value={row.accountIds}
                    onChange={(e) => setRow(i, { accountIds: Array.from(e.target.selectedOptions, (o) => o.value) })}
                  >
                    {sorted.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.code} {a.name}
                        {a.isGroup ? ' (group)' : ''}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="space-y-1 text-sm">
                  <span className={caption}>Account types</span>
                  <select
                    multiple
                    size={4}
                    aria-label={`Row ${i + 1} account types`}
                    className={cn(journalSelectClass, 'h-auto')}
                    value={row.accountTypes}
                    onChange={(e) => setRow(i, { accountTypes: Array.from(e.target.selectedOptions, (o) => o.value) })}
                  >
                    {ACCOUNT_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {typeLabel(t)}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            ) : null}
            {row.kind === 'FORMULA' ? <Input aria-label={`Row ${i + 1} formula`} value={row.formula ?? ''} maxLength={300} placeholder="REV - COGS" onChange={(e) => setRow(i, { formula: e.target.value })} /> : null}
            {row.kind !== 'HEADING' ? (
              <div className="flex flex-wrap items-center gap-4 text-xs">
                {row.kind === 'ACCOUNTS' ? (
                  <label className="flex min-h-6 cursor-pointer items-center gap-1.5">
                    <input type="checkbox" className="h-4 w-4 accent-primary" checked={row.creditPositive} onChange={(e) => setRow(i, { creditPositive: e.target.checked })} />
                    Credits positive (income, liabilities, equity)
                  </label>
                ) : null}
                <label className="flex min-h-6 cursor-pointer items-center gap-1.5">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={row.isPercent} onChange={(e) => setRow(i, { isPercent: e.target.checked })} />
                  Percentage
                </label>
                <label className="flex min-h-6 cursor-pointer items-center gap-1.5">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={row.bold} onChange={(e) => setRow(i, { bold: e.target.checked })} />
                  Bold
                </label>
                <label className="flex min-h-6 cursor-pointer items-center gap-1.5">
                  <input type="checkbox" className="h-4 w-4 accent-primary" checked={row.hidden} onChange={(e) => setRow(i, { hidden: e.target.checked })} />
                  Hidden (for formulas)
                </label>
                <label className="flex items-center gap-1">
                  Indent
                  <Input aria-label={`Row ${i + 1} indent`} type="number" min="0" max="4" className="h-7 w-14" value={row.indent} onChange={(e) => setRow(i, { indent: Math.max(0, Math.min(4, Number(e.target.value) || 0)) })} />
                </label>
              </div>
            ) : null}
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" onClick={() => setRows([...rows, blankRow('ACCOUNTS')])}>
          Add accounts row
        </Button>
        <Button size="sm" variant="outline" onClick={() => setRows([...rows, blankRow('FORMULA')])}>
          Add formula row
        </Button>
        <Button size="sm" variant="outline" onClick={() => setRows([...rows, blankRow('HEADING')])}>
          Add heading
        </Button>
      </div>
      {problem ? (
        <p className="text-sm text-muted-foreground" data-testid="statement-problem">
          {problem}
        </p>
      ) : null}
      <div className="flex gap-2">
        <Button onClick={onSave} disabled={problem !== null || save.isPending}>
          {save.isPending ? 'Saving…' : 'Save statement'}
        </Button>
        <Button variant="ghost" onClick={() => onDone()}>
          Close
        </Button>
      </div>
    </section>
  );
}

export default CustomStatementsPage;
