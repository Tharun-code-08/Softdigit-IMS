import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { CustomerFields } from '@/components/forms/CustomerFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCreateForm } from '@/hooks/use-create-form';
import { readCustomer, useCustomer, useRefreshCustomers, type Customer } from '@/hooks/use-customers';
import { useEditForm } from '@/hooks/use-edit-form';
import { patchCustomer, postCustomer, type SavedCustomer } from '@/hooks/use-save-customer';
import { useShopOfForm, useShopScope } from '@/hooks/use-shop-scope';
import { asSent } from '@/lib/as-sent';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { customerBody, customerEntry, customerPatch, customerProblems, CUSTOMER_ALIKE, CUSTOMER_LABELS, duplicateCustomerId, emptyCustomer, type CustomerEntry } from '@/lib/customer-form';
import { bothChangedText, type Opened } from '@/lib/kit/edit-rules';
import { knownFields } from '@/lib/kit/form-values';
import { rereadRecord } from '@/lib/kit/reread';
import { STEP_OFFLINE } from '@/lib/kit/step-rules';
import { useIsOnline } from '@/lib/network';
import { joinedAnswers, sameAnswers, storedAnswers, touchedAnswers } from '@/lib/kit/own-answers';
import { hasPermission } from '@/lib/permissions';
import { WALK_IN_CUSTOMER_CODE } from '@/lib/pos/walk-in';
import { customerKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

const OWN = { names: { customFields: 'own' }, groups: ['own'] } as const;

/** Add a customer, or change one. */
export default function EditCustomerScreen() {
  const user = useAuthStore((s) => s.user);
  // Without `id`, what was typed of them elsewhere comes along (components/QuickParty).
  const { id, ...given } = useLocalSearchParams<{ id?: string } & Partial<Record<keyof CustomerEntry, string>>>();
  if (!hasPermission(user, 'shop:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add or change customers." />
      </Screen>
    );
  }
  return id ? <ChangeCustomer id={id} /> : <NewCustomer given={knownFields(emptyCustomer(''), given)} />;
}

function NewCustomer({ given }: { given: Partial<CustomerEntry> }) {
  const isOnline = useIsOnline();
  const scope = useShopScope();
  const company = useCompanyFields('customers');
  const refreshCustomers = useRefreshCustomers();
  /** Who a refused one turned out to be: they are there already. */
  const [twin, setTwin] = useState<string | null>(null);
  const hasGiven = Object.keys(given).length > 0;

  const form = useCreateForm<CustomerEntry, Record<string, unknown>, SavedCustomer>({
    form: 'customer-new',
    start: () => emptyCustomer(scope.shopId),
    // The shop alone is not worth keeping.
    isEmpty: ({ shopId: _shopId, own, isActive: _isActive, ...texts }) => Object.keys(own).length === 0 && !Object.values(texts).some((text) => text.trim()),
    // An older draft would take the place of what comes along, and be written over by it.
    keepsDraft: !hasGiven,
    send: async (body, key) => {
      setTwin(null);
      try {
        return await postCustomer(body, key);
      } catch (error) {
        setTwin(duplicateCustomerId(error));
        throw error;
      }
    },
    // An older version of the app kept only what was sent.
    shownFrom: (request) => request as Partial<CustomerEntry>,
    route: (id) => `/customers/${id}` as Href,
    what: 'customer',
    saved: (customer) => `${customer?.customerName ?? 'Customer'} added`,
    onSaved: refreshCustomers,
    company,
    ...OWN,
  });
  useShopOfForm(scope, { current: form.values.shopId, isFresh: form.isFresh, locked: form.locked }, (id) => form.fillOver({ shopId: id }));

  const isGiven = useRef(false);
  const { isFresh, set } = form;
  useEffect(() => {
    if (!hasGiven || !isFresh || isGiven.current) return;
    isGiven.current = true;
    // Somebody has typed it, so it is not left without a question.
    set(given);
  }, [hasGiven, isFresh, set, given]);

  function save() {
    const { own, isActive: _isActive, shopId, ...values } = form.values;
    const wrong = { ...customerProblems(form.values, { isNew: true }), ...companyProblems(company, 'customers', {}, { own }) };
    const { body } = customerBody(values, false);
    void form.submit({ ...body, shopId, ...ownBody(company.own, own) }, wrong);
  }

  return (
    <FormPage
      form={form}
      foot={
        <>
          <SaveFooter {...form.foot} label="Add customer" onSave={save} reason={isOnline ? null : hasGiven ? STEP_OFFLINE : 'You’re offline. The customer is kept on this phone until you’re connected.'} />
          {twin && form.save.refusal ? <Button label="Open the customer" icon="open-outline" variant="secondary" onPress={() => router.replace(`/customers/${twin}` as Href)} /> : null}
        </>
      }
    >
      <CustomerFields form={form} own={company.own} shops={scope.shops} />
    </FormPage>
  );
}

function ChangeCustomer({ id }: { id: string }) {
  const query = useCustomer(id);
  if (query.data) return <ChangeForm customer={query.data} />;
  return <Screen>{query.isError ? <ErrorState message="Could not load this customer." onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;
}

function ChangeForm({ customer }: { customer: Customer }) {
  const { id } = customer;
  const queryClient = useQueryClient();
  const company = useCompanyFields('customers');
  const refreshCustomers = useRefreshCustomers();
  /** The own fields of the record as it was read last. */
  const stored = useRef(customer.customFields);
  const sent = useRef<CustomerEntry | null>(null);

  const openedOf = (now: Customer): Opened<CustomerEntry> => ({ version: now.updatedAt ?? '', values: customerEntry(now, storedAnswers(now.customFields)) });
  const form = useEditForm<CustomerEntry>({
    form: `customer-edit:${id}`,
    opened: openedOf(customer),
    read: async () => {
      const now = await rereadRecord(queryClient, customerKeys.detail(id), () => readCustomer(id));
      if (!now) throw new Error('This customer is no longer there.');
      stored.current = now.customFields;
      const { version, values } = openedOf(now);
      return { version, values: asSent(values, sent.current, CUSTOMER_ALIKE) };
    },
    send: async ({ typed, values, opened }) => {
      sent.current = values;
      await patchCustomer(id, { ...customerPatch(typed), ...ownBody(company.own, touchedAnswers(opened.values.own, values.own), stored.current ?? null) });
    },
    // The server does not compare versions of a customer.
    askFirst: (clashes) => confirmAction({ title: 'Save over it?', message: `Somebody changed this customer while you were typing.${bothChangedText(clashes, CUSTOMER_LABELS)}`, confirmLabel: 'Save my changes', cancelLabel: 'Back' }),
    what: 'customer',
    saved: 'Customer saved',
    onSaved: refreshCustomers,
    route: `/customers/${id}` as Href,
    labels: CUSTOMER_LABELS,
    same: { own: sameAnswers },
    joins: { own: joinedAnswers },
    company,
    ...OWN,
  });

  function save() {
    const { values, opened } = form;
    void form.submit({ ...customerProblems(values, { isNew: false, savedGstin: opened.values.taxId }), ...companyProblems(company, 'customers', {}, { own: touchedAnswers(opened.values.own, values.own), stored: customer.customFields ?? null }) });
  }

  return (
    <FormPage form={form} foot={<EditFooter {...form.foot} label="Save changes" onSave={save} />}>
      <CustomerFields form={form} own={company.own} stored={customer.customFields ?? null} isChange isWalkIn={customer.customerCode === WALK_IN_CUSTOMER_CODE} />
    </FormPage>
  );
}
