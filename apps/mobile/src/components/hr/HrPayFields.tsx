import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import type { HrMoneyAccount } from '@/hooks/use-hr-money-account';
import { accountHint, noAccountText } from '@/lib/hr/money-accounts';
import { monthOptionsOf } from '@/lib/hr/pay-setup-text';

/** Fields of payroll, beside those of HrFields. An amount is HrMoneyField there, sent with `sentAmount` (lib/hr/amounts). */

/** One of a few months, as YYYY-MM. For a page that goes from month to month it is HrMonthField (HrSteppers). */
export function HrMonthChoice({ label = 'Month', value, onChange, months, hint, error }: { label?: string; value: string; onChange: (month: string) => void; months: readonly string[]; hint?: string; error?: string }) {
  return <SelectField label={label} value={value} onChange={onChange} options={monthOptionsOf(months)} placeholder="Choose a month" hint={hint} error={error} />;
}

/**
 * Which bank or cash account of the books the money left, or came back to (hooks/use-hr-money-account). Nothing on a day on which the
 * books are not in use. `hint`: in place of the usual one, such as who sees the amount there.
 */
export function HrMoneyAccountField({ account, label = 'Paid from', hint, error }: { account: HrMoneyAccount; label?: 'Paid from' | 'Came to'; hint?: string; error?: string }) {
  const { how, isAsked, accounts, accountId, pick, retry } = account;
  if (retry) return <StaleNotice message="Could not load the accounts in the books." onRetry={retry} />;
  if (!isAsked) return null;
  if (accounts.length === 0) return <HrSheetText tone="warning">{noAccountText(how)}</HrSheetText>;
  return <SelectField label={label} value={accountId} onChange={pick} options={accounts.map(({ id, name }) => ({ value: id, label: name }))} placeholder="Choose an account" hint={hint ?? accountHint(how)} error={error} />;
}
