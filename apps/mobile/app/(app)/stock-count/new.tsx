import { useState } from 'react';
import type { Href } from 'expo-router';
import { ChooseProductsSheet } from '@/components/ChooseProductsSheet';
import { ErrorState } from '@/components/ErrorState';
import { ChoiceField, DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ShopChips } from '@/components/ShopChips';
import { showToast } from '@/components/Toast';
import { Button, Muted, Subtitle } from '@/components/ui';
import { useProductCategories } from '@/hooks/use-catalogue';
import { useCreateForm } from '@/hooks/use-create-form';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { postStocktake, useApprovers, useCounters, useRefreshStocktakes, useStartOnceMade } from '@/hooks/use-stock-count';
import { countBody, countedIn, countProblems, emptyCount, isEmptyCount, isForNow, notStockedWords, shownCount, withCounter, type CountForm, type NewStocktake } from '@/lib/count-form';
import { describeError } from '@/lib/errors';
import { humanizeCode } from '@/lib/format';
import { companyToday } from '@/lib/kit/clock';
import { useIsOnline } from '@/lib/network';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import type { CountType, Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

/** More people than this are chosen from a list that opens. */
const MOST_SHOWN = 5;
/** So many of the chosen products are named on the form. */
const NAMED = 5;

/** What is not stocked is named in a whole sentence. */
const LONG_MS = 6000;

/** What was made, and which of the chosen products the shop does not stock. */
type Made = { count: Stocktake; isMissing: string | null };
async function makeCount(request: NewStocktake, key: string): Promise<Made> {
  const count = await postStocktake(request, key);
  return { count, isMissing: notStockedWords(count, request) };
}

/** Stock › New count: what is counted in which shop, by whom, and who approves it. Whoever counts it right away goes straight on to counting. */
export default function NewStockCountScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const refreshCounts = useRefreshStocktakes();
  const startOnceMade = useStartOnceMade();
  const [isChoosing, setChoosing] = useState(false);

  const form = useCreateForm<CountForm, NewStocktake, Made>({
    form: 'stock-count-new',
    start: () => emptyCount(scope.shopId),
    isEmpty: isEmptyCount,
    shownFrom: shownCount,
    send: makeCount,
    idOf: ({ count }) => count.id,
    route: (id) => `/stock-count/${id}` as Href,
    what: 'count',
    saved: (made) => (made ? `Count ${made.count.sessionNumber} created` : 'Count created'),
    onSaved: async (id, made) => {
      await startOnceMade(id, made?.count ?? null);
      refreshCounts();
      if (made?.isMissing) showToast(made.isMissing, 'info', LONG_MS);
    },
    names: { approvalAssigneeId: 'approverId', assignedCounterIds: 'counterId', categoryFilter: 'category', productIds: 'products' },
  });
  const { values, set, locked } = form;
  const { shopId, countType } = values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));
  // A save that an earlier version of the app left unfinished names no shop, and is sent again as it is.
  const isOfEarlier = form.save.unknown !== null && !shopId;
  const needsShop = !shopId && !isOfEarlier && scope.shops.length > 0;
  const approvers = useApprovers(shopId, !needsShop);
  const counters = useCounters(shopId, useServerCan('count-lines') && !needsShop);
  const categories = useProductCategories(countType === 'CATEGORY');
  const names = categories.data ?? [];
  // Whoever counts does not approve.
  const people = (approvers.data ?? []).filter(({ id }) => id !== values.counterId);
  const today = companyToday();
  const shopName = scope.shops.find(({ id }) => id === shopId)?.shopName;

  const types: { value: CountType; title: string; body: string }[] = [
    { value: 'FULL', title: 'Full count', body: `Every product stocked at ${shopName ?? 'your shop'}.` },
    { value: 'CATEGORY', title: 'One category', body: 'Only products in the category you choose.' },
    { value: 'SPOT', title: 'Chosen products', body: values.products.length === 0 ? 'Only the products you choose.' : `${values.products.length} chosen.` },
  ];
  const counting = [{ value: '', label: 'Me' }, ...(counters.data ?? []).filter(({ id }) => id !== user?.id).map(({ id, name, role }) => ({ value: id, label: name, description: humanizeCode(role) }))];
  const chosen = values.products.slice(0, NAMED).map(({ code }) => code).join(', ');
  const choices = people.map(({ id, name, role }) => ({ id, name, role: humanizeCode(role) }));
  const save = () => (user ? form.submit(countBody(values, user.id), countProblems(values, approvers.data, counters.data)) : undefined);
  const reason = isReadOnly ? READ_ONLY_MESSAGE : isOnline ? null : 'You’re offline. A count is started while connected.';

  return (
    <PermissionGate permission={['shop:write', 'stock_count:write']}>
      <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label={isForNow(values, today) ? 'Start counting' : 'Create count'} onSave={() => void save()} reason={reason} />}>
        <Muted>{values.counterId ? 'The person you choose counts; someone else approves before stock is adjusted.' : 'You count; someone else approves before stock is adjusted.'}</Muted>

        <TextField label="Name (optional)" placeholder="Month-end count" maxLength={120} {...form.field('name')} />

        {isOfEarlier ? <Muted>It is a count of the shop you belong to.</Muted> : scope.shops.length > 1 || form.field('shopId').error ? (
          <MarkedGroup error={form.field('shopId').error}>
            <Subtitle>Shop</Subtitle>
            <ShopChips shops={scope.shops} value={shopId} onChange={(id) => (id === shopId ? undefined : set(countedIn(id)))} disabled={locked} />
          </MarkedGroup>
        ) : null}

        <Subtitle>What to count</Subtitle>
        <ChoiceField {...form.field('countType')} choices={types} />
        {countType !== 'CATEGORY' ? null : names.length > 0 ? (
          <SelectField label="Category" required placeholder="Choose the category" {...form.field('category')} options={names.map((name) => ({ value: name, label: name }))} />
        ) : (
          // The list could not be read: the name is typed, as on the product.
          <TextField label="Category" placeholder={categories.isLoading ? 'Loading categories…' : 'Category name (as on the product)'} {...form.field('category')} />
        )}
        {countType !== 'SPOT' ? null : (
          <MarkedGroup error={form.field('products').error}>
            {chosen ? <Words tone="muted">{`${chosen}${values.products.length > NAMED ? ` and ${values.products.length - NAMED} more` : ''}`}</Words> : null}
            <Button label={values.products.length > 0 ? 'Change the products' : 'Choose products'} icon="list-outline" variant="secondary" onPress={() => setChoosing(true)} disabled={locked || !shopId} />
          </MarkedGroup>
        )}

        {counters.data && counting.length > 1 ? (
          <SelectField label="Counted by" {...form.field('counterId')} options={counting} onChange={(id) => set((now) => withCounter(now, id))} />
        ) : null}

        <Subtitle>Who approves it</Subtitle>
        {needsShop ? <Muted>Choose the shop first.</Muted> : approvers.isLoading ? <Muted>Loading…</Muted> : approvers.data === undefined ? (
          <ErrorState message={`Could not load the people who can approve a count. ${describeError(approvers.error).message}`} onRetry={() => void approvers.refetch()} />
        ) : people.length === 0 ? (
          <MarkedGroup error={form.field('approverId').error}>
            <Muted>Nobody else can approve a count in this shop yet. Give a colleague permission to change stock first, on the website.</Muted>
          </MarkedGroup>
        ) : people.length > MOST_SHOWN ? (
          <SelectField label="Approver" required placeholder="Choose who approves" {...form.field('approverId')} options={choices.map(({ id, name, role }) => ({ value: id, label: name, description: role }))} />
        ) : (
          <ChoiceField {...form.field('approverId')} choices={choices.map(({ id, name, role }) => ({ value: id, title: name, body: role }))} />
        )}

        <DayField label="Scheduled date (optional)" {...form.field('scheduledDate')} min={today} isOptional />
        <TextField label="Remarks (optional)" multiline maxLength={1000} {...form.field('remarks')} />
      </FormPage>
      {isChoosing && !locked ? <ChooseProductsSheet shopId={shopId} chosen={values.products} onChange={(apply) => set((now) => ({ products: apply(now.products) }))} onClose={() => setChoosing(false)} /> : null}
    </PermissionGate>
  );
}
