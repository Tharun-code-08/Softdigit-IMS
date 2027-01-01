import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { GstinCheck, gstStateNameOf } from '@/components/gst/GstinCheck';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  CheckCircle2,
  Download,
  Eye,
  Pencil,
  Plus,
  Trash2,
  Users,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { PartyFinancePanel } from '@/components/parties/PartyFinancePanel';
import { PartyBookPanel } from '@/components/parties/PartyBookPanel';
import { CustomerWhatsAppConsent } from '@/components/customers/CustomerWhatsAppConsent';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, SearchInput, ConfirmDialog, CreatePageLayout, LoadingSkeleton, FormErrorBanner, EmptyState } from '@/components/shared';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSuccessPulse } from '@/hooks/use-success-pulse';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CustomFieldFilters } from '@/components/shared/custom-field-filters';
import { CustomFieldCells, CustomFieldHeads, CustomFieldsSection, CustomFieldValuesList } from '@/components/shared/custom-fields-section';
import { useCustomFieldFilters, useCustomFieldForm } from '@/hooks/use-custom-fields';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import { Input } from '@/components/ui/input';
import { GstStateInput } from '@/components/shared/GstStateInput';
import { CustomerGroupingFields } from '@/components/crm/CustomerGroupingFields';
import { useModuleUsable } from '@/hooks/use-module-config';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useCustomers,
  useCustomer,
  useCreateCustomer,
  useUpdateCustomer,
  type Customer,
} from '@/hooks/use-customers';
import { normalizePostalCodeInput, usePostalCodeLookup } from '@/hooks/use-postal-code-lookup';
import { useShops } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { useCookieConsentStore } from '@/store/cookieConsentStore';
import { isShopOnlyUser } from '@/lib/shop-scope';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { getApiErrorMessage } from '@/lib/api-error';
import { getDuplicateRecordDetails, toastDuplicateRecordError } from '@/lib/duplicate-error';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { formErrorMessage, parseApiFieldErrors } from '@/lib/field-errors';
import { resolvePreferredOrgId, syncPreferredOrgId } from '@/lib/cookie-consent';
import { checkExportAllowed } from '@/lib/export-gate';

const CustomerPoints = lazy(() => import('@/features/crm/loyalty/PointsCard').then((one) => ({ default: one.CustomerPoints })));

type StatusFilter = 'all' | 'active' | 'inactive';

type CustomerForm = {
  shopId: string;
  customerName: string;
  email: string;
  phone: string;
  taxId: string;
  pan: string;
  street: string;
  city: string;
  state: string;
  postalCode: string;
  /** B2.2: '' leaves the group and territory to the company default on create, and clears them on edit. */
  customerGroupId: string;
  territoryId: string;
  salesPersonId: string;
};

const emptyForm = (): CustomerForm => ({
  shopId: '',
  customerName: '',
  email: '',
  phone: '',
  taxId: '',
  pan: '',
  street: '',
  city: '',
  state: '',
  postalCode: '',
  customerGroupId: '',
  territoryId: '',
  salesPersonId: '',
});

function stripOptional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Empty → null so an edit can clear an optional field (undefined is dropped). */
function clearable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function customerInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || '??';
}

function avatarColor(name: string): string {
  const hues = [
    'bg-muted text-primary',
    'bg-sky-100 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300',
    'bg-violet-100 dark:bg-violet-500/15 text-violet-800 dark:text-violet-300',
    'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300',
    'bg-amber-100 dark:bg-amber-500/15 text-amber-800 dark:text-amber-300',
  ];
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) hash = name.charCodeAt(i) + hash * 31;
  return hues[Math.abs(hash) % hues.length];
}

function mergeCustomerPostalLookup(form: CustomerForm, lookup: { postalCode: string; city: string; state: string }) {
  const postalCode = normalizePostalCodeInput(form.postalCode);
  if (postalCode !== lookup.postalCode) return form;
  if (
    form.postalCode === lookup.postalCode &&
    form.city === lookup.city &&
    form.state === lookup.state
  ) {
    return form;
  }
  return {
    ...form,
    postalCode: lookup.postalCode,
    city: lookup.city,
    state: lookup.state,
  };
}

type KpiCardProps = {
  label: string;
  value: number;
  accent: string;
  icon: React.ReactNode;
};

function KpiCard({ label, value, accent, icon }: KpiCardProps) {
  return (
    <Card interactive className="m-kpi group overflow-hidden border-border bg-card shadow-xs transition-shadow duration-300 hover:shadow-lg">
      <CardContent className="flex items-center gap-3.5 p-4">
        <span className={cn('h-11 w-1.5 shrink-0 rounded-full', accent)} aria-hidden />
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted ring-1 ring-border transition-transform duration-300 group-hover:scale-105">
          {icon}
        </span>
        <div className="min-w-0">
          <p className="text-2xl font-bold tabular-nums leading-tight tracking-tight text-foreground">{value}</p>
          <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
        </div>
      </CardContent>
    </Card>
  );
}

type CustomerFormFieldsProps = {
  form: CustomerForm;
  setForm: React.Dispatch<React.SetStateAction<CustomerForm>>;
  showPlantSelect: boolean;
  shopLocked: boolean;
  shops: Array<{ id: string; shopName: string }>;
  resolvedShopId: string;
  functionalCookiesEnabled: boolean;
  fieldErrors?: Record<string, string>;
  /** A new customer (blank group and territory take the company default). */
  creating?: boolean;
  /** Zoho-style rows (label on the left, sized fields) for the full-page form; the narrow edit sheet stacks. */
  rows?: boolean;
};

function CustomerFormFields({
  form,
  setForm,
  showPlantSelect,
  shopLocked,
  shops,
  resolvedShopId,
  functionalCookiesEnabled,
  fieldErrors = {},
  creating = false,
  rows = false,
}: CustomerFormFieldsProps) {
  const postalLookup = usePostalCodeLookup(form.postalCode);

  useEffect(() => {
    if (!postalLookup.data) return;
    setForm((prev) => mergeCustomerPostalLookup(prev, postalLookup.data));
  }, [postalLookup.data, setForm]);

  return (
    <div className={rows ? 'form-rows' : 'space-y-4'}>
      <div className={rows ? 'fr-lg' : 'space-y-2'}>
        <Label htmlFor="customer-name">Name *</Label>
        <Input
          id="customer-name"
          required
          value={form.customerName}
          onChange={(e) => setForm((p) => ({ ...p, customerName: e.target.value }))}
          aria-invalid={Boolean(fieldErrors.customerName)}
          className={cn(fieldErrors.customerName && 'motion-field-error')}
        />
      </div>
      {showPlantSelect && !shopLocked && shops.length > 0 ? (
        <div className={rows ? 'fr-md' : 'space-y-2'}>
          <Label htmlFor="customer-plant">Plant *</Label>
          <Select
            value={form.shopId || resolvedShopId}
            onValueChange={(v) => {
              setForm((p) => ({ ...p, shopId: v }));
              syncPreferredOrgId(v, functionalCookiesEnabled);
            }}
          >
            <SelectTrigger id="customer-plant">
              <SelectValue placeholder="Select plant" />
            </SelectTrigger>
            <SelectContent>
              {shops.map((s) => (
                <SelectItem key={s.id} value={s.id}>
                  {s.shopName}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      <div className={rows ? 'fr-pair' : 'grid gap-3 md:grid-cols-2'}>
        <div className={rows ? 'fr-md' : 'space-y-2'}>
          <Label htmlFor="customer-gstin">GSTIN</Label>
          <Input
            id="customer-gstin"
            value={form.taxId}
            onChange={(e) => setForm((p) => ({ ...p, taxId: e.target.value }))}
            placeholder="15-character GSTIN"
          />
          <GstinCheck
            gstin={form.taxId}
            onUse={(d) =>
              setForm((p) => ({
                ...p,
                customerName: p.customerName.trim() ? p.customerName : d.tradeName ?? d.legalName,
                pan: p.pan.trim() ? p.pan : d.gstin.slice(2, 12),
                street: d.address ?? p.street,
                city: d.city ?? p.city,
                state: gstStateNameOf(d.stateCode) ?? p.state,
                postalCode: d.pincode ?? p.postalCode,
              }))
            }
          />
        </div>
        <div className={rows ? 'fr-sm' : 'space-y-2'}>
          <Label htmlFor="customer-pan">PAN</Label>
          <Input
            id="customer-pan"
            value={form.pan}
            onChange={(e) => setForm((p) => ({ ...p, pan: e.target.value }))}
            placeholder="10-character PAN"
          />
        </div>
      </div>
      <div className={rows ? 'fr-pair' : 'space-y-4'}>
        <div className={rows ? 'fr-md' : 'space-y-2'}>
          <Label htmlFor="customer-email">Email</Label>
          <Input
            id="customer-email"
            type="email"
            value={form.email}
            onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
            aria-invalid={Boolean(fieldErrors.email)}
            className={cn(fieldErrors.email && 'motion-field-error')}
          />
        </div>
        <div className={rows ? 'fr-sm' : 'space-y-2'}>
          <Label htmlFor="customer-phone">Phone</Label>
          <Input
            id="customer-phone"
            type="tel"
            value={form.phone}
            onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))}
          />
        </div>
      </div>
      <div className={rows ? 'fr-xl' : 'space-y-2'}>
        <Label htmlFor="customer-street">Street / address line</Label>
        <Input
          id="customer-street"
          value={form.street}
          onChange={(e) => setForm((p) => ({ ...p, street: e.target.value }))}
          placeholder="Building, street, locality"
        />
      </div>
      <div className={rows ? 'fr-pair' : 'grid gap-3 md:grid-cols-3'}>
        <div className={rows ? 'fr-sm m-half' : 'space-y-2'}>
          <Label htmlFor="customer-postal-code">ZIP / postal code</Label>
          <Input
            id="customer-postal-code"
            aria-describedby="customer-postal-code-help"
            value={form.postalCode}
            inputMode="numeric"
            maxLength={6}
            onChange={(e) =>
              setForm((p) => ({ ...p, postalCode: normalizePostalCodeInput(e.target.value) }))
            }
          />
          <p id="customer-postal-code-help" className="text-xs text-muted-foreground">
            {postalLookup.isFetching
              ? 'Fetching city from postal code...'
              : postalLookup.data
                ? `Auto-filled ${postalLookup.data.city}, ${postalLookup.data.state}.`
                : postalLookup.errorMessage
                  ? postalLookup.errorMessage
                  : 'Enter a 6-digit postal code to auto-fill city and state.'}
          </p>
        </div>
        <div className={rows ? 'fr-md m-half' : 'space-y-2'}>
          <Label htmlFor="customer-city">City</Label>
          <Input
            id="customer-city"
            value={form.city}
            onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))}
          />
        </div>
        <div className={rows ? 'fr-md' : 'space-y-2'}>
          <Label htmlFor="customer-state">State</Label>
          <GstStateInput id="customer-state" value={form.state} taxId={form.taxId} onChange={(state) => setForm((p) => ({ ...p, state }))} />
        </div>
      </div>
      <CustomerGroupingFields value={form} creating={creating} rows={rows} onChange={(patch) => setForm((p) => ({ ...p, ...patch }))} />
    </div>
  );
}

function buildCustomerPayload(form: CustomerForm, resolvedShopId: string) {
  return {
    shopId: resolvedShopId || undefined,
    customerName: form.customerName.trim(),
    email: stripOptional(form.email),
    phone: stripOptional(form.phone),
    taxId: stripOptional(form.taxId)?.toUpperCase?.(),
    pan: stripOptional(form.pan)?.toUpperCase?.(),
    street: stripOptional(form.street),
    city: stripOptional(form.city),
    state: stripOptional(form.state),
    postalCode: stripOptional(form.postalCode),
    // B2.2: left out, the group and territory take the company default.
    ...(form.customerGroupId ? { customerGroupId: form.customerGroupId } : {}),
    ...(form.territoryId ? { territoryId: form.territoryId } : {}),
    ...(form.salesPersonId ? { salesPersonId: form.salesPersonId } : {}),
    isActive: true,
  };
}

function CustomersCreateView() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const functionalCookiesEnabled = useCookieConsentStore((state) => state.preferences.functional);
  const shopLocked = isShopOnlyUser(user);
  const [form, setForm] = useState(emptyForm);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');

  const { data: shops = [] } = useShops();
  const createCustomer = useCreateCustomer();
  const updateCustomer = useUpdateCustomer();
  const { pulseClass, triggerPulse } = useSuccessPulse();

  const resolvedShopId = resolvePreferredOrgId(
    shops.map((shop) => shop.id),
    user?.shopId,
    form.shopId,
  );

  useEffect(() => {
    syncPreferredOrgId(user?.shopId ? null : resolvedShopId, functionalCookiesEnabled);
  }, [functionalCookiesEnabled, resolvedShopId, user?.shopId]);

  const customFieldForm = useCustomFieldForm('customers');
  // The entries are kept as a draft on this device until the customer is created.
  const draft = useFormDraft('customer', { form, custom: customFieldForm.values }, (saved) => {
    setForm({ ...emptyForm(), ...saved.form });
    for (const [key, value] of Object.entries(saved.custom ?? {})) customFieldForm.setValue(key, value);
  });

  const submitCreate = async () => {
    if (!form.customerName.trim()) {
      toast.error('Customer name is required');
      return;
    }
    if (!resolvedShopId) {
      toast.error('Please select a plant');
      return;
    }

    if (!customFieldForm.validate()) return;

    setIsSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      await createCustomer.mutateAsync({ ...buildCustomerPayload(form, resolvedShopId), ...customFieldForm.payload() });
      draft.clear();
      triggerPulse();
      showActionSuccess({ message: 'Customer created' });
      navigate('/customers');
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      const duplicate = getDuplicateRecordDetails(err);
      if (duplicate) {
        toastDuplicateRecordError(err, {
          navigate: (path, state) => navigate(path, { state }),
          onRestore: async (details) => {
            await updateCustomer.mutateAsync({
              id: details.recordId,
              payload: { isActive: true },
            });
            toast.success('Customer restored');
            navigate('/customers', { state: { duplicateRecordId: details.recordId } });
          },
          fallback: 'Failed to create customer',
        });
        setFormError(getApiErrorMessage(err, 'Customer already exists'));
        return;
      }
      const errors = parseApiFieldErrors(err);
      setFieldErrors(errors);
      const message = formErrorMessage(errors) || getApiErrorMessage(err, 'Failed to create customer');
      setFormError(message);
      showActionError({ message, retry: () => void submitCreate() });
    } finally {
      setIsSubmitting(false);
    }
  };

  const onCreate = () => void submitCreate();

  return (
    <CreatePageLayout
      title="Add customer"
      description="Register a new sales customer"
      backTo="/customers"
    >
      <Card className={cn(pulseClass)}>
        <CardHeader>
          <CardTitle>Customer details</CardTitle>
        </CardHeader>
        <CardContent className={cn('space-y-5', isSubmitting && 'opacity-90')} {...draft.bind}>
          <DraftNotice draft={draft} />
          <FormErrorBanner message={formError} onRetry={() => void submitCreate()} />
          <CustomerFormFields
            form={form}
            setForm={setForm}
            showPlantSelect
            shopLocked={shopLocked}
            shops={shops}
            resolvedShopId={resolvedShopId}
            functionalCookiesEnabled={functionalCookiesEnabled}
            fieldErrors={fieldErrors}
            creating
            rows
          />
          <CustomFieldsSection form={customFieldForm} />
          <div className="m-sticky-actions md:contents">
            <Button
              onClick={onCreate}
              loading={isSubmitting}
              loadingLabel="Creating…"
            >
              Add Customer
            </Button>
          </div>
        </CardContent>
      </Card>
    </CreatePageLayout>
  );
}

function CustomersListView() {
  const crmUsable = useModuleUsable()('crm-groups');
  const navigate = useNavigate();
  const [recordParams, setRecordParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const functionalCookiesEnabled = useCookieConsentStore((state) => state.preferences.functional);
  const shopLocked = isShopOnlyUser(user);
  const [search, setSearch] = useState(() => recordParams.get('search') ?? '');
  useEffect(() => { setSearch(recordParams.get('search') ?? ''); }, [recordParams]);
  const debouncedSearch = useDebouncedValue(search, 300);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [viewing, setViewing] = useState<Customer | null>(null);
  const linkedCustomer = useCustomer(recordParams.get('record') ?? '', !!recordParams.get('record'));
  useEffect(() => { if (linkedCustomer.data) setViewing(linkedCustomer.data); }, [linkedCustomer.data]);
  useEffect(() => { if (linkedCustomer.isError) toast.error('This customer is unavailable or you do not have access.'); }, [linkedCustomer.isError]);
  const [deactivateTarget, setDeactivateTarget] = useState<Customer | null>(null);
  const [form, setForm] = useState(emptyForm());

  const customFieldFilters = useCustomFieldFilters('customers');
  const { data: customers = [], isLoading } = useCustomers(debouncedSearch, {
    customFieldFilter: customFieldFilters.param,
    fetchAll: !debouncedSearch.trim(),
  });
  const isSearchPending = search !== debouncedSearch || (isLoading && search.trim().length > 0);
  const { data: shops = [] } = useShops();
  const updateCustomer = useUpdateCustomer();

  const resolvedShopId = resolvePreferredOrgId(
    shops.map((shop) => shop.id),
    user?.shopId,
    form.shopId,
  );

  const filtered = useMemo(() => {
    return customers.filter((c) => {
      if (statusFilter === 'active' && !c.isActive) return false;
      if (statusFilter === 'inactive' && c.isActive) return false;
      return true;
    });
  }, [customers, statusFilter]);

  const stats = useMemo(() => {
    const active = customers.filter((c) => c.isActive).length;
    return { total: customers.length, active };
  }, [customers]);

  useEffect(() => {
    syncPreferredOrgId(user?.shopId ? null : resolvedShopId, functionalCookiesEnabled);
  }, [functionalCookiesEnabled, resolvedShopId, user?.shopId]);

  const customFieldForm = useCustomFieldForm('customers');

  function openEdit(c: Customer) {
    setEditing(c);
    customFieldForm.reset(c);
    setForm({
      shopId: '',
      customerName: c.customerName,
      email: c.email ?? '',
      phone: c.phone ?? '',
      taxId: c.taxId ?? '',
      pan: c.pan ?? '',
      street: c.street ?? '',
      city: c.city ?? '',
      state: c.state ?? '',
      postalCode: c.postalCode ?? '',
      customerGroupId: c.customerGroupId ?? '',
      territoryId: c.territoryId ?? '',
      salesPersonId: c.salesPersonId ?? '',
    });
    setSheetOpen(true);
  }

  async function onSaveEdit() {
    if (!editing) return;
    if (!form.customerName.trim()) {
      toast.error('Customer name is required');
      return;
    }

    const payload = {
      customerName: form.customerName.trim(),
      email: clearable(form.email),
      phone: clearable(form.phone),
      taxId: clearable(form.taxId)?.toUpperCase() ?? null,
      pan: clearable(form.pan)?.toUpperCase() ?? null,
      street: clearable(form.street),
      city: clearable(form.city),
      state: clearable(form.state),
      postalCode: clearable(form.postalCode),
      // B2.2: sent only while customer groups are on (the fields show then); blank clears.
      ...(crmUsable ? { customerGroupId: form.customerGroupId || null, territoryId: form.territoryId || null, salesPersonId: form.salesPersonId || null } : {}),
      ...customFieldForm.payload(),
    };
    if (!customFieldForm.validate()) return;

    try {
      await updateCustomer.mutateAsync({ id: editing.id, payload });
      toast.success('Customer updated');
      setSheetOpen(false);
      setEditing(null);
      setForm(emptyForm());
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      toast.error(getApiErrorMessage(err, 'Failed to save customer'));
    }
  }

  async function onDeactivate() {
    if (!deactivateTarget) return;
    try {
      await updateCustomer.mutateAsync({
        id: deactivateTarget.id,
        payload: { isActive: false },
      });
      toast.success(`${deactivateTarget.customerName} deactivated`);
      setDeactivateTarget(null);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to deactivate customer'));
    }
  }

  function onExportCsv() {
    if (!checkExportAllowed()) return;
    const columns: CsvColumn<Customer>[] = [
      { header: 'Code', value: (r) => r.customerCode },
      { header: 'Name', value: (r) => r.customerName },
      { header: 'Email', value: (r) => r.email ?? '' },
      { header: 'Phone', value: (r) => r.phone ?? '' },
      { header: 'GSTIN', value: (r) => r.taxId ?? '' },
      { header: 'PAN', value: (r) => r.pan ?? '' },
      { header: 'City', value: (r) => r.city ?? '' },
      { header: 'Status', value: (r) => (r.isActive ? 'Active' : 'Inactive') },
    ];
    downloadCsv('customers.csv', toCsv(filtered, columns));
    toast.success('CSV exported');
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Customers"
        description={`${stats.total} registered customer${stats.total === 1 ? '' : 's'}`}
      >
        <Button variant="outline" onClick={onExportCsv} disabled={filtered.length === 0}>
          <Download className="mr-2 h-4 w-4" />
          Export CSV
        </Button>
        <Button onClick={() => navigate('/customers/new')}>
          <Plus className="mr-2 h-4 w-4" />
          Add Customer
        </Button>
      </PageHeader>

      <div className="grid gap-3 sm:grid-cols-2">
        <KpiCard
          label="Total Customers"
          value={stats.total}
          accent="bg-primary"
          icon={<Users className="h-5 w-5 text-primary" />}
        />
        <KpiCard
          label="Active"
          value={stats.active}
          accent="bg-emerald-500"
          icon={<CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />}
        />
      </div>

      <Card className="border-border/90 shadow-xs">
        <CardContent className="space-y-4 p-4 pt-4">
          <div className="m-filters flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <SearchInput
              placeholder="Search by name, code or email…"
              value={search}
              onChange={setSearch}
              isSearching={isSearchPending}
              showNoResults={!isLoading && !isSearchPending && search.trim().length > 0 && filtered.length === 0}
              noResultsMessage="No customers match your search."
              className="m-wide w-full sm:max-w-md"
            />
            <CustomFieldFilters fields={customFieldFilters.fields} values={customFieldFilters.values} onChange={customFieldFilters.change} />
            <Select
              value={statusFilter}
              onValueChange={(v) => setStatusFilter(v as StatusFilter)}
            >
              <SelectTrigger className="m-wide h-9 w-full sm:w-[160px]" aria-label="Filter by status">
                <SelectValue placeholder="Status" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="overflow-x-auto rounded-lg border">
            {isLoading ? (
              <div className="p-4">
                <LoadingSkeleton rows={8} cols={9} />
              </div>
            ) : filtered.length === 0 ? (
              <EmptyState
                icon={Users}
                title={search.trim() || statusFilter !== 'all' ? 'No customers match your filters' : 'No customers yet'}
                description={
                  search.trim() || statusFilter !== 'all'
                    ? 'Try a different search term or status filter.'
                    : 'Add your first customer to start recording sales and quotations.'
                }
                action={
                  !search.trim() && statusFilter === 'all' ? (
                    <Button onClick={() => navigate('/customers/new')}>
                      <Plus className="mr-2 h-4 w-4" />
                      Add Customer
                    </Button>
                  ) : undefined
                }
              />
            ) : (
            <Table>
              <TableHeader>
                <TableRow className="bg-muted/80">
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    Customer
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    Code
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    Contact
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    Email
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    Phone
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    GSTIN
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    PAN
                  </TableHead>
                  <TableHead className="text-xs font-semibold uppercase tracking-wide">
                    Status
                  </TableHead>
                  <CustomFieldHeads fields={customFieldFilters.fields} />
                  <TableHead className="text-right text-xs font-semibold uppercase tracking-wide">
                    Actions
                  </TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filtered.map((c) => (
                    <TableRow key={c.id} className="hover:bg-muted/50" onOpen={() => setViewing(c)}>
                      <TableCell>
                        <div className="flex items-center gap-2.5">
                          <span
                            className={cn(
                              'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold',
                              avatarColor(c.customerName),
                            )}
                          >
                            {customerInitials(c.customerName)}
                          </span>
                          <span className="min-w-32 font-medium text-foreground">{c.customerName}</span>
                        </div>
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{c.customerCode}</TableCell>
                      <TableCell className="text-muted-foreground">
                        {c.city || c.state || '—'}
                      </TableCell>
                      <TableCell className="max-w-[180px] truncate text-muted-foreground" title={c.email || undefined}>
                        {c.email || '—'}
                      </TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{c.phone || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{c.taxId || '—'}</TableCell>
                      <TableCell className="whitespace-nowrap text-muted-foreground">{c.pan || '—'}</TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            'inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium',
                            c.isActive
                              ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                              : 'bg-muted text-muted-foreground',
                          )}
                        >
                          {c.isActive ? 'Active' : 'Inactive'}
                        </span>
                      </TableCell>
                      <CustomFieldCells fields={customFieldFilters.fields} values={c.customFields} />
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-1">
                          <Button
                            size="sm"
                            variant="ghost"
                            title="View"
                            aria-label={`View ${c.customerName}`}
                            onClick={() => setViewing(c)}
                          >
                            <Eye className="h-4 w-4" />
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            title="Edit"
                            aria-label={`Edit ${c.customerName}`}
                            onClick={() => openEdit(c)}
                          >
                            <Pencil className="h-4 w-4" />
                          </Button>
                          {c.isActive && (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="text-destructive hover:bg-destructive/10"
                              title="Deactivate"
                              aria-label={`Deactivate ${c.customerName}`}
                              onClick={() => setDeactivateTarget(c)}
                            >
                              <Trash2 className="h-4 w-4" />
                            </Button>
                          )}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
              </TableBody>
            </Table>
            )}
          </div>
        </CardContent>
      </Card>

      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          if (!open) {
            setEditing(null);
            setForm(emptyForm());
          }
        }}
      >
        <SheetContent className="overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Edit Customer</SheetTitle>
            <SheetDescription>Update customer details.</SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-4">
            <CustomerFormFields
              form={form}
              setForm={setForm}
              showPlantSelect={false}
              shopLocked={shopLocked}
              shops={shops}
              resolvedShopId={resolvedShopId}
              functionalCookiesEnabled={functionalCookiesEnabled}
            />
            <CustomFieldsSection form={customFieldForm} />
            <Button
              className="w-full"
              disabled={updateCustomer.isPending}
              onClick={onSaveEdit}
            >
              {updateCustomer.isPending ? 'Saving…' : 'Save Changes'}
            </Button>
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={Boolean(viewing)} onOpenChange={(open) => { if (!open) { setViewing(null); setRecordParams(params => { params.delete('record'); return params; }, { replace: true }); } }}>
        <SheetContent className="overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>{viewing?.customerName}</SheetTitle>
            <SheetDescription>{viewing?.customerCode}</SheetDescription>
          </SheetHeader>
          {viewing && (
            <dl className="mt-6 space-y-3 text-sm max-md:mt-4 max-md:grid max-md:grid-cols-2 max-md:gap-x-4 max-md:gap-y-3 max-md:space-y-0 max-md:[overflow-wrap:anywhere]">
              <div>
                <dt className="text-muted-foreground">Email</dt>
                <dd>{viewing.email || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Phone</dt>
                <dd>{viewing.phone || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">GSTIN</dt>
                <dd>{viewing.taxId || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">PAN</dt>
                <dd>{viewing.pan || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Location</dt>
                <dd>
                  {[viewing.city, viewing.state].filter(Boolean).join(', ') || '—'}
                </dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Postal code</dt>
                <dd>{viewing.postalCode || '—'}</dd>
              </div>
              <div>
                <dt className="text-muted-foreground">Status</dt>
                <dd>{viewing.isActive ? 'Active' : 'Inactive'}</dd>
              </div>
            </dl>
          )}
          {viewing && (
            <div className="mt-6">
              <CustomerWhatsAppConsent customerId={viewing.id} />
            </div>
          )}
          {viewing && (
            <div className="mt-6">
              <PartyFinancePanel kind="customer" partyId={viewing.id} />
            </div>
          )}
          {viewing && (
            <div className="mt-6">
              <PartyBookPanel kind="customer" partyId={viewing.id} />
            </div>
          )}
          {viewing ? <Suspense fallback={null}><CustomerPoints customerId={viewing.id} /></Suspense> : null}
          {viewing && (
            <div className="mt-6">
              <CustomFieldValuesList fields={customFieldFilters.fields} values={viewing.customFields} />
            </div>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(deactivateTarget)}
        onOpenChange={(open) => !open && setDeactivateTarget(null)}
        title="Deactivate customer?"
        description={
          deactivateTarget
            ? `Deactivate ${deactivateTarget.customerName}? They will no longer appear in active lists.`
            : ''
        }
        confirmLabel="Deactivate"
        variant="destructive"
        loading={updateCustomer.isPending}
        onConfirm={onDeactivate}
      />
    </div>
  );
}

export function CustomersPage({ createOnly = false }: { createOnly?: boolean }) {
  return (
    <AppLayout active="Customers">
      {createOnly ? <CustomersCreateView /> : <CustomersListView />}
    </AppLayout>
  );
}
