import type { Href } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { ChoiceField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { FormPage } from '@/components/kit/FormPage';
import { PermissionGate } from '@/components/PermissionGate';
import { SaveFooter } from '@/components/SaveFooter';
import { SelectField } from '@/components/SelectField';
import { ShopChips } from '@/components/ShopChips';
import { Muted, Subtitle } from '@/components/ui';
import { useProductCategories } from '@/hooks/use-catalogue';
import { useCreateForm } from '@/hooks/use-create-form';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { postStocktake, useApprovers, useRefreshStocktakes } from '@/hooks/use-stock-count';
import { countBody, countedIn, countProblems, emptyCount, isEmptyCount, shownCount, type CountForm, type NewStocktake } from '@/lib/count-form';
import { describeError } from '@/lib/errors';
import { humanizeCode } from '@/lib/format';
import { useIsOnline } from '@/lib/network';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import type { CountType, Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';

/** More people than this are chosen from a list that opens. */
const MOST_SHOWN = 5;

/** Stock › New count: what is counted in which shop, and who approves it. The person who starts it counts. */
export default function NewStockCountScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const refreshCounts = useRefreshStocktakes();

  const form = useCreateForm<CountForm, NewStocktake, Stocktake>({
    form: 'stock-count-new',
    start: () => emptyCount(scope.shopId),
    isEmpty: isEmptyCount,
    shownFrom: shownCount,
    send: postStocktake,
    route: (id) => `/stock-count/${id}` as Href,
    what: 'count',
    saved: (count) => (count ? `Count ${count.sessionNumber} started` : 'Count started'),
    onSaved: refreshCounts,
    names: { approvalAssigneeId: 'approverId', categoryFilter: 'category' },
  });
  const { values, set, locked } = form;
  const { shopId, countType } = values;
  useShopOfForm(scope, { current: shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));
  // A save that an earlier version of the app left unfinished names no shop, and is sent again as it is.
  const isOfEarlier = form.save.unknown !== null && !shopId;
  const needsShop = !shopId && !isOfEarlier && scope.shops.length > 0;
  const approvers = useApprovers(shopId, !needsShop);
  const categories = useProductCategories(countType === 'CATEGORY');
  const names = categories.data ?? [];
  const people = approvers.data ?? [];
  const shopName = scope.shops.find(({ id }) => id === shopId)?.shopName;

  const types: { value: CountType; title: string; body: string }[] = [
    { value: 'FULL', title: 'Full count', body: `Every product stocked at ${shopName ?? 'your shop'}.` },
    { value: 'CATEGORY', title: 'One category', body: 'Only products in the category you choose.' },
  ];
  const choices = people.map(({ id, name, role }) => ({ id, name, role: humanizeCode(role) }));
  const save = () => (user ? form.submit(countBody(values, user.id), countProblems(values, approvers.data)) : undefined);
  const reason = isReadOnly ? READ_ONLY_MESSAGE : isOnline ? null : 'You’re offline. A count is started while connected.';

  return (
    <PermissionGate permission={['shop:write', 'stock_count:write']}>
      <FormPage form={form} hidesKeyboard foot={<SaveFooter {...form.foot} label="Start counting" onSave={() => void save()} reason={reason} />}>
        <Muted>You count; someone else approves before stock is adjusted.</Muted>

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

        <Subtitle>Who approves it</Subtitle>
        {needsShop ? <Muted>Choose the shop first.</Muted> : approvers.isLoading ? <Muted>Loading…</Muted> : approvers.data === undefined ? (
          <ErrorState message={`Could not load the people who can approve a count. ${describeError(approvers.error).message}`} onRetry={() => void approvers.refetch()} />
        ) : people.length === 0 ? (
          <MarkedGroup error={form.field('approverId').error}>
            <Muted>Nobody else can approve a count in this shop yet. Give a colleague permission to change stock first, on the website.</Muted>
          </MarkedGroup>
        ) : people.length > MOST_SHOWN ? (
          <SelectField label="Approver" required placeholder="Choose approver" {...form.field('approverId')} options={choices.map(({ id, name, role }) => ({ value: id, label: name, description: role }))} />
        ) : (
          <ChoiceField {...form.field('approverId')} choices={choices.map(({ id, name, role }) => ({ value: id, title: name, body: role }))} />
        )}

        <TextField label="Remarks (optional)" multiline maxLength={1000} {...form.field('remarks')} />
      </FormPage>
    </PermissionGate>
  );
}
