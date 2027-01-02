import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { router, type Href } from 'expo-router';
import { ExpenseGate } from '@/components/cash/ExpenseGate';
import { DayField, MarkedGroup, MoneyField, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Words } from '@/components/kit/Parts';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ChoiceChips, ShopChips } from '@/components/ShopChips';
import { Unavailable } from '@/components/Unavailable';
import { Button, Muted, Subtitle } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { postCashExpense, useExpenseApprovers, useRefreshExpenses } from '@/hooks/use-cash-expenses';
import { useCreateForm } from '@/hooks/use-create-form';
import { useMoney } from '@/hooks/use-party-money';
import { useShifts } from '@/hooks/use-pos';
import { useRecentPicks } from '@/hooks/use-recent-picks';
import { usePaymentModes } from '@/hooks/use-record-payment';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { useBillAccounts } from '@/hooks/use-supplier-bills';
import { getApiErrorMessage } from '@/lib/api-error';
import { BOOKS_NOT_STARTED } from '@/lib/books-state';
import { cashFirst, emptyExpense, expenseBody, expenseProblems, isEmptyExpense, methodOf, NOTE_MOST, NUMBER_MOST, savedText, shiftHint, type CashExpense, type ExpenseBody, type ExpenseForm } from '@/lib/cash-expense';
import { companyToday } from '@/lib/kit/clock';
import { amountOf } from '@/lib/kit/money-field';
import { useIsOnline } from '@/lib/network';
import { accountText } from '@/lib/payment-form';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { colors, spacing, typography } from '@/theme';

const LIST = '/cash-expenses' as Href;

/** A small expense paid in cash. It is saved and posted in one step, and only while connected: whether the cash of that day is counted only the server knows. */
export default function NewCashExpenseScreen() {
  return (
    <ExpenseGate>
      <NewExpense />
    </ExpenseGate>
  );
}

function NewExpense() {
  const isOnline = useIsOnline();
  const now = useActionContext();
  const scope = useShopScope();
  const money = useMoney();
  const refresh = useRefreshExpenses();
  const accountsQuery = useBillAccounts();
  const modesQuery = usePaymentModes('customer');
  const { picks, remember } = useRecentPicks('expense-account');
  /** Once the server has asked for one the field stays, also while the amount is typed again. */
  const [needsApprover, setNeedsApprover] = useState(false);
  /** Something was sent in this visit. One of an earlier visit can be found as the form opens, and is not what the person came for. */
  const isSentNow = useRef(false);

  const form = useCreateForm<ExpenseForm, ExpenseBody, CashExpense>({
    form: 'cash-expense-new',
    start: () => emptyExpense(scope.shopId, companyToday()),
    isEmpty: isEmptyExpense,
    send: (body, key) => {
      isSentNow.current = true;
      return postCashExpense(body, key);
    },
    what: 'expense',
    saved: savedText,
    onSaved: (_id, _saved, isHere) => {
      refresh();
      setNeedsApprover(false);
      // To the list, also when the form was opened from a Home: there is no page of one expense for everybody.
      if (isHere && isSentNow.current) router.dismissTo(LIST);
    },
  });
  const { values, locked, isFresh, fill, mark } = form;
  useShopOfForm(scope, { current: values.shopId, isFresh, locked }, (shopId) => form.fillOver({ shopId }));

  const accounts = (accountsQuery.data?.accounts ?? []).filter(({ rootType }) => rootType === 'EXPENSE');
  // The account that this person has used last, where it is still in use.
  const usual = accounts.find(({ id }) => id === picks[0]?.id)?.id;
  const isToFill = isFresh && values.accountId === '' && usual !== undefined;
  useEffect(() => {
    if (isToFill) fill({ accountId: usual });
  }, [isToFill, usual, fill]);

  const { refusal } = form.save;
  useEffect(() => {
    if (refusal?.code !== 'APPROVER_REQUIRED') return;
    setNeedsApprover(true);
    mark({ approverId: 'Choose who approves it' });
  }, [refusal, mark]);
  const asksApprover = needsApprover || values.approverId !== '';
  const approvers = useExpenseApprovers(asksApprover);

  const modes = cashFirst(modesQuery.data ?? []);
  const method = methodOf(values.method, modes);
  // The ways to pay could not be read. Cash is one in any case, and another one of a draft may be gone.
  const isUnsure = modes.length === 0 && method !== 'Cash';
  const shownMethods = modes.length > 0 ? modes.map(({ name }) => name) : isUnsure ? [method, 'Cash'] : [method];
  const { onChange: setMethod, error: wrongMethod } = form.field('method');
  const account = accountText(method, modes);

  const openShifts = useShifts(now.can('shop:read') && now.usable('invoices') ? values.shopId : '', 'OPEN').data ?? [];
  const isCash = modes.find(({ name }) => name === method)?.type === 'CASH';
  const amount = amountOf(values.amount);

  if (accountsQuery.data?.booksActive === false && form.save.unknown === null) return <Unavailable icon="calculator-outline" title={BOOKS_NOT_STARTED} message="Set up your books on the website. After that cash expenses can be saved here." />;

  function save() {
    const wrong = expenseProblems(values, { method, accounts, today: companyToday() });
    const used = accounts.find(({ id }) => id === values.accountId);
    if (Object.keys(wrong).length === 0 && used) remember({ id: used.id, title: used.name });
    void form.submit(expenseBody(values, method), wrong);
  }

  /** What has to come first. What the person has to put right is marked at the tap. */
  function waitsFor(): string | null {
    if (now.isReadOnly) return READ_ONLY_MESSAGE;
    if (!isOnline) return 'You’re offline. The expense is kept on this phone until you’re connected.';
    // What was read before is good enough.
    if (!accountsQuery.data) return accountsQuery.isError ? getApiErrorMessage(accountsQuery.error) : 'Getting the accounts…';
    if (modesQuery.isLoading) return 'Loading the ways to pay…';
    return isUnsure ? `Could not check whether “${method}” is still a way to pay. Choose Cash, or open this page again.` : null;
  }

  return (
    <FormPage
      form={form}
      foot={
        <>
          <SaveFooter {...form.foot} label="Save expense" onSave={save} reason={waitsFor()} wrong={isOnline && (accountsQuery.isLoadingError || (isUnsure && !modesQuery.isLoading))} />
          {form.save.unknown ? null : <Muted style={styles.note}>You’ll be asked to confirm it’s you.</Muted>}
        </>
      }
    >
      {scope.shops.length > 1 || form.field('shopId').error ? (
        <MarkedGroup error={form.field('shopId').error}>
          <Subtitle>Shop</Subtitle>
          <ShopChips shops={scope.shops} value={values.shopId} onChange={form.field('shopId').onChange} disabled={locked} />
        </MarkedGroup>
      ) : null}
      <MoneyField label="Amount *" {...form.field('amount')} />
      <TextField label="What for *" {...form.field('note')} placeholder="Such as tea and snacks" maxLength={NOTE_MOST} />
      <SelectField label="Account" required {...form.field('accountId')} placeholder="Choose the account" options={accounts.map(({ id, code, name }) => ({ value: id, label: `${code} ${name}` }))} />
      <MarkedGroup error={wrongMethod}>
        <Text style={styles.label}>Paid from *</Text>
        <ChoiceChips options={shownMethods.map((name) => ({ value: name, label: name }))} value={method} onChange={setMethod} disabled={locked} />
        {account ? <Muted style={styles.below}>{account}</Muted> : null}
      </MarkedGroup>
      {isCash && openShifts.length > 0 ? <Words tone="muted">{shiftHint(amount ? money(amount) : 'as much')}</Words> : null}
      <DayField label="Day" {...form.field('date')} max={companyToday()} />
      <TextField label="Bill number" {...form.field('reference')} maxLength={NUMBER_MOST} />
      {asksApprover && approvers.isError ? (
        <MarkedGroup error={`Could not load who can approve it. ${getApiErrorMessage(approvers.error)}`}>
          <Button label="Try again" variant="secondary" size="sm" fullWidth={false} onPress={() => void approvers.refetch()} loading={approvers.isFetching} />
        </MarkedGroup>
      ) : asksApprover ? (
        <SelectField
          label="Who approves it?"
          {...form.field('approverId')}
          placeholder={approvers.isLoading ? 'Loading…' : 'Choose a person'}
          options={(approvers.data ?? []).map(({ id, name }) => ({ value: id, label: name }))}
          hint={approvers.data?.length === 0 ? 'Nobody else in your company can approve it. Give somebody that right on the website.' : 'It is posted once they have approved it.'}
        />
      ) : null}
      <Words tone="muted">No GST is claimed here. For a bill with GST use “Supplier bill”.</Words>
    </FormPage>
  );
}

const styles = StyleSheet.create({
  label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: 6 },
  below: { marginBottom: spacing.md },
  note: { textAlign: 'center', fontSize: typography.size.sm },
});
