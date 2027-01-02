import { useEffect, useRef, useState } from 'react';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { SupplierFields } from '@/components/forms/SupplierFields';
import { EditFooter } from '@/components/kit/EditFooter';
import { FormPage } from '@/components/kit/FormPage';
import { SaveFooter } from '@/components/SaveFooter';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useCompanyFields } from '@/hooks/use-company-fields';
import { useCreateForm } from '@/hooks/use-create-form';
import { useEditForm } from '@/hooks/use-edit-form';
import { patchSupplier, postSupplier, type SavedSupplier } from '@/hooks/use-save-supplier';
import { readSupplier, useRefreshSuppliers, useSupplier, type Supplier } from '@/hooks/use-suppliers';
import { asSent } from '@/lib/as-sent';
import { companyProblems, ownBody } from '@/lib/company-fields';
import { duplicateRecordId } from '@/lib/customer-form';
import { bothChangedText, type Opened } from '@/lib/kit/edit-rules';
import { knownFields } from '@/lib/kit/form-values';
import { rereadRecord } from '@/lib/kit/reread';
import { STEP_OFFLINE } from '@/lib/kit/step-rules';
import { useIsOnline } from '@/lib/network';
import { joinedAnswers, sameAnswers, storedAnswers, touchedAnswers } from '@/lib/kit/own-answers';
import { hasPermission } from '@/lib/permissions';
import { supplierKeys } from '@/lib/query-keys';
import { emptySupplier, EMPTY_SUPPLIER, ONE_TIME_SUPPLIER_CODE, supplierBody, SUPPLIER_ALIKE, supplierEntry, SUPPLIER_LABELS, supplierPatch, supplierProblems, type SupplierEntry, type SupplierForm } from '@/lib/supplier-form';
import { useAuthStore } from '@/store/authStore';

const OWN = { names: { customFields: 'own' }, groups: ['own'] } as const;

/** Add a supplier, or change one. */
export default function EditSupplierScreen() {
  const user = useAuthStore((s) => s.user);
  // Without `id`, what was typed of them elsewhere comes along (components/QuickParty).
  const { id, ...given } = useLocalSearchParams<{ id?: string } & Partial<SupplierForm>>();
  if (!hasPermission(user, 'supplier:write')) {
    return (
      <Screen>
        <EmptyState icon="lock-closed-outline" message="Your role can’t add or change suppliers." />
      </Screen>
    );
  }
  return id ? <ChangeSupplier id={id} /> : <NewSupplier given={knownFields(EMPTY_SUPPLIER, given)} />;
}

/** Who a refused one turned out to be: they are there already. */
const OpenTwin = ({ id }: { id: string }) => <Button label="Open the supplier" icon="open-outline" variant="secondary" onPress={() => router.replace(`/suppliers/${id}` as Href)} />;

function NewSupplier({ given }: { given: Partial<SupplierForm> }) {
  const isOnline = useIsOnline();
  const company = useCompanyFields('suppliers');
  const refreshSuppliers = useRefreshSuppliers();
  const [twin, setTwin] = useState<string | null>(null);
  const hasGiven = Object.keys(given).length > 0;

  const form = useCreateForm<SupplierEntry, Record<string, unknown>, SavedSupplier>({
    form: 'supplier-new',
    start: emptySupplier,
    // An older draft would take the place of what comes along, and be written over by it.
    keepsDraft: !hasGiven,
    send: async (body, key) => {
      setTwin(null);
      try {
        return await postSupplier(body, key);
      } catch (error) {
        setTwin(duplicateRecordId(error));
        throw error;
      }
    },
    shownFrom: (request) => request as Partial<SupplierEntry>,
    route: (id) => `/suppliers/${id}` as Href,
    what: 'supplier',
    saved: (supplier) => `${supplier?.supplierName ?? 'Supplier'} added`,
    onSaved: refreshSuppliers,
    company,
    ...OWN,
  });

  const isGiven = useRef(false);
  const { isFresh, set } = form;
  useEffect(() => {
    if (!hasGiven || !isFresh || isGiven.current) return;
    isGiven.current = true;
    // Somebody has typed it, so it is not left without a question.
    set(given);
  }, [hasGiven, isFresh, set, given]);

  function save() {
    const { own, isActive: _isActive, ...values } = form.values;
    const wrong = { ...supplierProblems(values), ...companyProblems(company, 'suppliers', {}, { own }) };
    const { body } = supplierBody(values, false);
    void form.submit({ ...body, ...ownBody(company.own, own) }, wrong);
  }

  return (
    <FormPage
      form={form}
      foot={
        <>
          <SaveFooter {...form.foot} label="Add supplier" onSave={save} reason={isOnline ? null : hasGiven ? STEP_OFFLINE : 'You’re offline. The supplier is kept on this phone until you’re connected.'} />
          {twin && form.save.refusal ? <OpenTwin id={twin} /> : null}
        </>
      }
    >
      <SupplierFields form={form} own={company.own} />
    </FormPage>
  );
}

function ChangeSupplier({ id }: { id: string }) {
  const query = useSupplier(id);
  if (query.data) return <ChangeForm supplier={query.data} />;
  return <Screen>{query.isError ? <ErrorState message="Could not load this supplier." onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;
}

function ChangeForm({ supplier }: { supplier: Supplier }) {
  const { id } = supplier;
  const queryClient = useQueryClient();
  const company = useCompanyFields('suppliers');
  const refreshSuppliers = useRefreshSuppliers();
  const [twin, setTwin] = useState<string | null>(null);
  /** The own fields of the record as it was read last. */
  const stored = useRef(supplier.customFields);
  const sent = useRef<SupplierEntry | null>(null);

  const openedOf = (now: Supplier): Opened<SupplierEntry> => ({ version: now.updatedAt ?? '', values: supplierEntry(now, storedAnswers(now.customFields)) });
  const form = useEditForm<SupplierEntry>({
    form: `supplier-edit:${id}`,
    opened: openedOf(supplier),
    read: async () => {
      const now = await rereadRecord(queryClient, supplierKeys.detail(id), () => readSupplier(id));
      if (!now) throw new Error('This supplier is no longer there.');
      stored.current = now.customFields;
      const { version, values } = openedOf(now);
      return { version, values: asSent(values, sent.current, SUPPLIER_ALIKE) };
    },
    send: async ({ typed, values, opened }) => {
      setTwin(null);
      sent.current = values;
      try {
        await patchSupplier(id, { ...supplierPatch(typed), ...ownBody(company.own, touchedAnswers(opened.values.own, values.own), stored.current ?? null) });
      } catch (error) {
        setTwin(duplicateRecordId(error));
        throw error;
      }
    },
    // The server does not compare versions of a supplier.
    askFirst: (clashes) => confirmAction({ title: 'Save over it?', message: `Somebody changed this supplier while you were typing.${bothChangedText(clashes, SUPPLIER_LABELS)}`, confirmLabel: 'Save my changes', cancelLabel: 'Back' }),
    what: 'supplier',
    saved: 'Supplier saved',
    onSaved: refreshSuppliers,
    route: `/suppliers/${id}` as Href,
    labels: SUPPLIER_LABELS,
    same: { own: sameAnswers },
    joins: { own: joinedAnswers },
    company,
    ...OWN,
  });

  function save() {
    const { values, opened } = form;
    void form.submit({ ...supplierProblems(values, opened.values.taxId), ...companyProblems(company, 'suppliers', {}, { own: touchedAnswers(opened.values.own, values.own), stored: supplier.customFields ?? null }) });
  }

  return (
    <FormPage
      form={form}
      foot={
        <>
          <EditFooter {...form.foot} label="Save changes" onSave={save} />
          {twin && form.foot.refusal ? <OpenTwin id={twin} /> : null}
        </>
      }
    >
      <SupplierFields form={form} own={company.own} stored={supplier.customFields ?? null} isChange isOneTime={supplier.supplierCode === ONE_TIME_SUPPLIER_CODE} />
    </FormPage>
  );
}
