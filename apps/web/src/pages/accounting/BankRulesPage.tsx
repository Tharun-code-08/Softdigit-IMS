import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryState } from '@/components/shared/query-state';
import { useConfirm } from '@/hooks/use-confirm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useGlAccounts } from '@/hooks/accounting/use-accounting-status';
import {
  type BankAccount,
  type BankRule,
  type BankRuleAction,
  type BankRuleInput,
  type BankRulePreview,
  type BankRuleSide,
  useBankAccounts,
  useBankRules,
  useCreateBankRule,
  useDeleteBankRule,
  usePreviewBankRule,
  useUpdateBankRule,
} from '@/hooks/accounting/use-banking';
import { accountNeedsShop } from '@/hooks/accounting/use-journal-entries';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day, masked, money } from './banking-format';
import { selectClass } from './StatementTable';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3 align-top';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));
const SIDES: { value: BankRuleSide; label: string }[] = [
  { value: 'OUT', label: 'Money out' },
  { value: 'IN', label: 'Money in' },
  { value: 'ANY', label: 'Either' },
];

type Draft = {
  name: string;
  bankAccountId: string;
  side: BankRuleSide;
  matchText: string;
  amountMin: string;
  amountMax: string;
  action: BankRuleAction;
  accountId: string;
  shopId: string;
  remarks: string;
  priority: string;
};
const emptyDraft = (): Draft => ({ name: '', bankAccountId: '', side: 'OUT', matchText: '', amountMin: '', amountMax: '', action: 'JOURNAL', accountId: '', shopId: '', remarks: '', priority: '100' });
const draftFrom = (r: BankRule): Draft => ({
  name: r.name,
  bankAccountId: r.bankAccountId ?? '',
  side: r.side,
  matchText: r.matchText,
  amountMin: r.amountMin ?? '',
  amountMax: r.amountMax ?? '',
  action: r.action,
  accountId: r.accountId ?? '',
  shopId: r.shopId ?? '',
  remarks: r.remarks ?? '',
  priority: String(r.priority),
});
const amountOrNull = (v: string) => (v.trim() === '' ? null : Number(v));

/** The conditions of a rule in words: "money out, with CHRG or CHARGES, up to 1,000.00". */
function describeConditions(r: Pick<BankRule, 'side' | 'matchText' | 'amountMin' | 'amountMax'>): string {
  const words = r.matchText
    .split(',')
    .map((w) => w.trim())
    .filter(Boolean);
  const side = r.side === 'IN' ? 'Money in' : r.side === 'OUT' ? 'Money out' : 'Money in or out';
  const amount =
    r.amountMin && r.amountMax ? `, ${money(r.amountMin)} to ${money(r.amountMax)}` : r.amountMin ? `, ${money(r.amountMin)} or more` : r.amountMax ? `, up to ${money(r.amountMax)}` : '';
  return `${side} with ${words.map((w) => `“${w}”`).join(' or ')}${amount}`;
}

/**
 * Bank rules (accounting roadmap 5.2b): statement lines the books will not otherwise have (charges, interest, standing
 * transfers) recorded as bank journals, or set aside, when their words, side and amount fit. Rules run after the
 * automatic matching, on import and from Match automatically, the first fitting rule by order handling a line.
 */
export function BankRulesPage() {
  const canEdit = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');
  const rulesQuery = useBankRules();
  const { data: accounts = [] } = useBankAccounts();
  const [editing, setEditing] = useState<BankRule | null>(null);
  return (
    <div className="space-y-6">
      <PageHeader title="Bank rules" description="Record charges, interest and other bank-only lines as journals, or set lines aside, by their words">
        <Button asChild variant="outline">
          <Link to="/accounting/banking/reconcile">Bank reconciliation</Link>
        </Button>
      </PageHeader>
      <section className={section} aria-labelledby="bank-rules-heading">
        <h2 id="bank-rules-heading" className="font-semibold">
          Rules
        </h2>
        <p className="text-sm text-muted-foreground">
          Rules run after the automatic matching, when a statement is imported and when you press Match automatically. The first rule that fits a line, in this order,
          handles it. A line is left to you when the books hold a posting of its amount nearby, or when its journal would need approval.
        </p>
        <QueryState query={rulesQuery} what="bank rules" emptyTitle="No rules yet">
          {(rules) => <RulesTable rules={rules} canEdit={canEdit} onEdit={setEditing} />}
        </QueryState>
      </section>
      {canEdit ? <RuleForm key={editing?.id ?? 'new'} rule={editing} accounts={accounts} onDone={() => setEditing(null)} /> : null}
    </div>
  );
}

function RulesTable({ rules, canEdit, onEdit }: { rules: BankRule[]; canEdit: boolean; onEdit: (r: BankRule) => void }) {
  const update = useUpdateBankRule();
  const remove = useDeleteBankRule();
  const { confirm, confirmDialog } = useConfirm();
  const onRemove = async (r: BankRule) => {
    if (!(await confirm({ title: `Delete the rule “${r.name}”?`, description: 'Lines it handled stay as they are.', confirmLabel: 'Delete rule', variant: 'destructive' }))) return;
    remove.mutate({ id: r.id }, { onSuccess: () => toast.success('Rule deleted'), onError: fail('Could not delete the rule') });
  };
  return (
    <div className="overflow-x-auto">
      {confirmDialog}
      <table className="w-full min-w-[56rem] text-sm" data-testid="bank-rules">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className={th}>Order</th>
            <th className={th}>Rule</th>
            <th className={th}>When a line is</th>
            <th className={th}>Then</th>
            <th className={cn(th, 'text-right')}>Used</th>
            <th className="py-2" />
          </tr>
        </thead>
        <tbody>
          {rules.map((r) => (
            <tr key={r.id} className={cn('border-b border-border/60 last:border-0', !r.isActive && 'text-muted-foreground')} data-testid={`rule-${r.id}`}>
              <td className={cn(td, 'tabular-nums')}>{r.priority}</td>
              <td className={td}>
                <div className="font-medium">{r.name}</div>
                <div className="text-xs text-muted-foreground">{r.bankAccount ? `${r.bankAccount.bankName} ${masked(r.bankAccount.accountNumber)}` : 'Every bank account'}</div>
              </td>
              <td className={td}>{describeConditions(r)}</td>
              <td className={td}>
                {r.action === 'IGNORE' ? (
                  'Set aside'
                ) : (
                  <>
                    Journal to {r.account ? `${r.account.code} ${r.account.name}` : '—'}
                    {r.shop ? <div className="text-xs text-muted-foreground">{r.shop.shopName}</div> : null}
                  </>
                )}
              </td>
              <td className={cn(td, 'text-right tabular-nums')}>
                {r.timesApplied}
                {r.lastAppliedAt ? <div className="text-xs text-muted-foreground">last {day(r.lastAppliedAt)}</div> : null}
              </td>
              <td className="py-1.5 text-right align-top whitespace-nowrap">
                {canEdit ? (
                  <>
                    <label className="mr-2 inline-flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        className="h-4 w-4 accent-primary"
                        aria-label={`${r.name} is on`}
                        checked={r.isActive}
                        disabled={update.isPending}
                        onChange={(e) => update.mutate({ id: r.id, isActive: e.target.checked }, { onError: fail('Could not change the rule') })}
                      />
                      On
                    </label>
                    <Button size="sm" variant="ghost" onClick={() => onEdit(r)}>
                      Edit
                    </Button>
                    <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => void onRemove(r)}>
                      Delete
                    </Button>
                  </>
                ) : r.isActive ? (
                  ''
                ) : (
                  <span className="text-xs">Off</span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function RuleForm({ rule, accounts, onDone }: { rule: BankRule | null; accounts: BankAccount[]; onDone: () => void }) {
  const create = useCreateBankRule();
  const update = useUpdateBankRule();
  const preview = usePreviewBankRule();
  const { data: ledgers = [] } = useGlAccounts();
  const { data: shops = [] } = useShops();
  const [draft, setDraft] = useState<Draft>(() => (rule ? draftFrom(rule) : emptyDraft()));
  const [checked, setChecked] = useState<BankRulePreview | null>(null);
  const set = (key: keyof Draft) => (e: { target: { value: string } }) => {
    setChecked(null);
    setDraft((d) => ({ ...d, [key]: e.target.value }));
  };
  const bank = accounts.find((a) => a.id === draft.bankAccountId) ?? null;
  const bankLedgers = new Set(accounts.map((a) => a.glAccountId));
  // Receivable and payable lines need a customer or supplier, which a rule cannot name; the bank's own ledger is the other side.
  const postable = useMemo(
    () =>
      ledgers
        .filter((l) => !l.isGroup && l.isActive && !l.isFrozen && l.accountType !== 'RECEIVABLE' && l.accountType !== 'PAYABLE' && l.id !== bank?.glAccountId)
        .sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true })),
    [ledgers, bank?.glAccountId],
  );
  const account = postable.find((l) => l.id === draft.accountId);
  const shopNeeded = draft.action === 'JOURNAL' && accountNeedsShop(account) && !bank?.shopId;
  const min = amountOrNull(draft.amountMin);
  const max = amountOrNull(draft.amountMax);
  const problem = !draft.name.trim()
    ? 'Name the rule.'
    : !draft.matchText.split(',').some((w) => w.trim())
      ? 'Give the words or phrases to look for.'
      : min !== null && max !== null && min > max
        ? 'The smallest amount is more than the largest.'
        : draft.action === 'JOURNAL' && !draft.accountId
          ? 'Choose the account the journal goes to.'
          : shopNeeded && !draft.shopId
            ? `${account?.code} ${account?.name} needs a shop.`
            : null;
  const conditions = { bankAccountId: draft.bankAccountId || null, side: draft.side, matchText: draft.matchText, amountMin: min, amountMax: max };
  const toInput = (): BankRuleInput => ({
    name: draft.name.trim(),
    ...conditions,
    action: draft.action,
    accountId: draft.action === 'JOURNAL' ? draft.accountId : null,
    shopId: draft.action === 'JOURNAL' ? draft.shopId || null : null,
    remarks: draft.action === 'JOURNAL' ? draft.remarks.trim() || null : null,
    priority: Number(draft.priority) || 100,
  });
  const onCheck = () => preview.mutate(conditions, { onSuccess: setChecked, onError: fail('Could not check the rule') });
  const onSave = () => {
    const done = {
      onSuccess: () => {
        toast.success(rule ? 'Rule saved' : 'Rule added');
        setDraft(emptyDraft());
        setChecked(null);
        onDone();
      },
      onError: fail('Could not save the rule'),
    };
    if (rule) update.mutate({ id: rule.id, ...toInput() }, done);
    else create.mutate(toInput(), done);
  };
  return (
    <section className={section} aria-labelledby="rule-form-heading" data-testid="rule-form">
      <h2 id="rule-form-heading" className="font-semibold">
        {rule ? `Edit “${rule.name}”` : 'Add a rule'}
      </h2>
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Rule name" maxLength={100} value={draft.name} onChange={set('name')} placeholder="Bank charges" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Bank account</span>
          <select aria-label="Rule bank account" className={selectClass} value={draft.bankAccountId} onChange={set('bankAccountId')}>
            <option value="">Every bank account</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.bankName} {masked(a.accountNumber)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Order (lower runs first)</span>
          <Input aria-label="Rule order" type="number" min={0} max={10000} value={draft.priority} onChange={set('priority')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Money</span>
          <select aria-label="Rule money" className={selectClass} value={draft.side} onChange={set('side')}>
            {SIDES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm md:col-span-2">
          <span className={caption}>Words or phrases in the narration or reference (any of them, comma-separated)</span>
          <Input aria-label="Rule words" maxLength={300} value={draft.matchText} onChange={set('matchText')} placeholder="CHRG, CHARGES, SMS ALERT" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Amount from (optional)</span>
          <Input aria-label="Rule amount from" type="number" min={0} step="0.01" value={draft.amountMin} onChange={set('amountMin')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Amount up to (optional)</span>
          <Input aria-label="Rule amount up to" type="number" min={0} step="0.01" value={draft.amountMax} onChange={set('amountMax')} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Then</span>
          <select aria-label="Rule action" className={selectClass} value={draft.action} onChange={set('action')}>
            <option value="JOURNAL">Record a bank journal</option>
            <option value="IGNORE">Set the line aside</option>
          </select>
        </label>
        {draft.action === 'JOURNAL' ? (
          <>
            <label className="space-y-1 text-sm">
              <span className={caption}>Journal to account</span>
              <select aria-label="Rule account" className={selectClass} value={draft.accountId} onChange={set('accountId')}>
                <option value="">Choose an account…</option>
                {postable.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.code} {l.name}
                    {bankLedgers.has(l.id) ? ' (bank)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Shop{shopNeeded ? '' : ' (optional)'}</span>
              <select aria-label="Rule shop" className={selectClass} value={draft.shopId} onChange={set('shopId')}>
                <option value="">{shopNeeded ? 'Choose a shop…' : bank?.shopId ? "The bank account's shop" : 'No shop'}</option>
                {shops.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.shopName}
                  </option>
                ))}
              </select>
            </label>
            <label className="space-y-1 text-sm">
              <span className={caption}>Journal remarks (optional)</span>
              <Input aria-label="Rule remarks" maxLength={500} value={draft.remarks} onChange={set('remarks')} placeholder="The line's narration" />
            </label>
          </>
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button onClick={onSave} disabled={problem !== null || create.isPending || update.isPending}>
          {rule ? 'Save rule' : 'Add rule'}
        </Button>
        <Button variant="outline" onClick={onCheck} disabled={!draft.matchText.trim() || preview.isPending}>
          Check against lines to reconcile
        </Button>
        {rule ? (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
        {problem && (draft.name || draft.matchText) ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
      {checked ? (
        <div className="space-y-1 text-sm" data-testid="rule-preview">
          <p>{checked.count ? `It fits ${checked.count} line${checked.count === 1 ? '' : 's'} still to reconcile:` : 'It fits no line still to reconcile.'}</p>
          {checked.lines.length ? (
            <ul className="list-disc pl-5 text-muted-foreground">
              {checked.lines.slice(0, 10).map((l) => (
                <li key={l.id}>
                  {day(l.txnDate)} · {l.description} · {l.side === 'IN' ? 'in' : 'out'} {money(l.amount)}
                </li>
              ))}
            </ul>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}

export default BankRulesPage;
