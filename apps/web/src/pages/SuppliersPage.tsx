import { useEffect, useId, useMemo, useState, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { GstinCheck, gstStateNameOf } from '@/components/gst/GstinCheck';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  Building2,
  CheckCircle2,
  Download,
  Eye,
  Mail,
  Pencil,
  Phone,
  Plus,
  Truck,
  Star,
  Trash2,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { PartyFinancePanel } from '@/components/parties/PartyFinancePanel';
import { PartyBookPanel } from '@/components/parties/PartyBookPanel';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, SearchInput, ConfirmDialog, CreatePageLayout, LoadingSkeleton, EmptyState } from '@/components/shared';
import { OneTimeSuppliersPanel } from '@/components/suppliers/OneTimeSuppliersPanel';
import { isOneTimeSupplier } from '@/lib/casual-parties';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { useSuccessPulse } from '@/hooks/use-success-pulse';
import { showActionSuccess } from '@/lib/action-feedback';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { CustomFieldFilters } from '@/components/shared/custom-field-filters';
import { CustomFieldCells, CustomFieldHeads, CustomFieldsSection, CustomFieldValuesList } from '@/components/shared/custom-fields-section';
import { useCustomFieldFilters, useCustomFieldForm } from '@/hooks/use-custom-fields';
import { useFormDraft } from '@/hooks/use-form-draft';
import { DraftNotice } from '@/components/shared/draft-notice';
import { Input } from '@/components/ui/input';
import { GstStateInput } from '@/components/shared/GstStateInput';
import { useTdsOverview } from '@/hooks/accounting/use-tds';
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
  SheetHeader,
  SheetTitle,
  SheetDescription,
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
  useSuppliers,
  useSupplier,
  useCreateSupplier,
  useUpdateSupplier,
  useRequestSupplierDeletion,
  useSupplierDeletionImpact,
  type Supplier,
  type CreateSupplierPayload,
} from '@/hooks/use-suppliers';
import {
  normalizePostalCodeInput,
  usePostalCodeLookup,
  type PostalCodeLookup,
} from '@/hooks/use-postal-code-lookup';
import { useCompanies } from '@/hooks/use-companies';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';

type SupplierFormState = {
  companyId: string;
  supplierCode: string;
  supplierName: string;
  taxId: string;
  vatNumber: string;
  /** '' for none. */
  tdsSectionId: string;
  categories: string;
  contactPerson: string;
  email: string;
  phone: string;
  street: string;
  paymentTerms: string;
  bankName: string;
  accountNumber: string;
  routingNumber: string;
  iban: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  rating: number;
};

type StatusFilter = 'all' | 'active' | 'inactive';

const emptyForm = (): SupplierFormState => ({
  companyId: '',
  supplierCode: '',
  supplierName: '',
  taxId: '',
  vatNumber: '',
  tdsSectionId: '',
  categories: '',
  contactPerson: '',
  email: '',
  phone: '',
  street: '',
  paymentTerms: 'Net 30',
  bankName: '',
  accountNumber: '',
  routingNumber: '',
  iban: '',
  city: '',
  state: '',
  postalCode: '',
  country: '',
  rating: 3,
});

function formFromSupplier(s: Supplier): SupplierFormState {
  return {
    companyId: s.companyId ?? '',
    supplierCode: s.supplierCode ?? '',
    supplierName: s.supplierName ?? '',
    taxId: s.taxId ?? '',
    vatNumber: s.vatNumber ?? '',
    tdsSectionId: s.tdsSectionId ?? '',
    categories: (s.categories ?? []).join(', '),
    contactPerson: s.contactPerson ?? '',
    email: s.email ?? '',
    phone: s.phone ?? '',
    street: s.street ?? '',
    paymentTerms: s.paymentTerms ?? 'Net 30',
    bankName: s.bankName ?? '',
    accountNumber: s.accountNumber ?? '',
    routingNumber: s.routingNumber ?? '',
    iban: s.iban ?? '',
    city: s.city ?? '',
    state: s.state ?? '',
    postalCode: s.postalCode ?? '',
    country: s.country ?? '',
    rating: s.rating ?? 3,
  };
}

function formToPayload(form: SupplierFormState): CreateSupplierPayload {
  return {
    companyId: form.companyId || undefined,
    supplierCode: form.supplierCode || undefined,
    supplierName: form.supplierName,
    taxId: form.taxId ? form.taxId.toUpperCase() : undefined,
    vatNumber: form.vatNumber ? form.vatNumber.toUpperCase() : undefined,
    tdsSectionId: form.tdsSectionId || undefined,
    rating: form.rating,
    categories: form.categories
      .split(',')
      .map((item) => item.trim())
      .filter(Boolean),
    contactPerson: form.contactPerson,
    email: form.email,
    phone: form.phone,
    street: form.street || undefined,
    city: form.city || undefined,
    state: form.state || undefined,
    postalCode: form.postalCode || undefined,
    country: form.country || undefined,
    paymentTerms: form.paymentTerms || undefined,
    bankName: form.bankName || undefined,
    accountNumber: form.accountNumber || undefined,
    routingNumber: form.routingNumber || undefined,
    iban: form.iban || undefined,
  };
}

/** Empty → null so an edit can clear an optional field (undefined is dropped). */
function clearable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function formToUpdatePayload(form: SupplierFormState) {
  return {
    ...formToPayload(form),
    taxId: form.taxId.trim() ? form.taxId.trim().toUpperCase() : null,
    vatNumber: form.vatNumber.trim() ? form.vatNumber.trim().toUpperCase() : null,
    tdsSectionId: form.tdsSectionId || null,
    contactPerson: clearable(form.contactPerson),
    email: clearable(form.email),
    phone: clearable(form.phone),
    street: clearable(form.street),
    city: clearable(form.city),
    state: clearable(form.state),
    postalCode: clearable(form.postalCode),
    country: clearable(form.country),
    paymentTerms: clearable(form.paymentTerms),
    bankName: clearable(form.bankName),
    accountNumber: clearable(form.accountNumber),
    routingNumber: clearable(form.routingNumber),
    iban: clearable(form.iban),
  };
}

function supplierInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function StarRating({ value }: { value: number }) {
  const rounded = Math.min(5, Math.max(0, Math.round(value)));
  return (
    <div className="flex items-center gap-0.5" role="img" aria-label={`${rounded} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((i) => (
        <Star
          key={i}
          className={cn(
            'h-4 w-4',
            i <= rounded ? 'fill-amber-400 text-amber-400' : 'text-slate-300 dark:text-slate-600',
          )}
        />
      ))}
    </div>
  );
}

function mergeSupplierPostalLookup(
  form: SupplierFormState,
  lookup: PostalCodeLookup,
): SupplierFormState {
  const postalCode = normalizePostalCodeInput(form.postalCode);
  if (postalCode !== lookup.postalCode) return form;

  const nextCountry =
    !form.country.trim() || form.country.trim().toLowerCase() === 'india'
      ? lookup.country
      : form.country;

  if (
    form.postalCode === lookup.postalCode &&
    form.city === lookup.city &&
    form.state === lookup.state &&
    form.country === nextCountry
  ) {
    return form;
  }

  return {
    ...form,
    postalCode: lookup.postalCode,
    city: lookup.city,
    state: lookup.state,
    country: nextCountry,
  };
}

function KpiCard({
  label,
  value,
  accent,
  icon,
}: {
  label: string;
  value: number;
  accent: string;
  icon: ReactNode;
}) {
  return (
    <Card interactive className="group overflow-hidden border-border bg-card shadow-xs transition-shadow duration-300 hover:shadow-lg">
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

function SupplierFormFields({
  form,
  setForm,
  companies,
  codeHint,
  rows = false,
}: {
  form: SupplierFormState;
  setForm: Dispatch<SetStateAction<SupplierFormState>>;
  companies: Array<{ id: string; companyName: string }>;
  codeHint?: string;
  /** Zoho-style rows (label on the left, sized fields) for the full-page form; the edit sheet keeps its grid. */
  rows?: boolean;
}) {
  const postalLookup = usePostalCodeLookup(form.postalCode);
  // The form renders in the create page and the edit sheet, so ids are unique per instance.
  const uid = useId();
  const fid = (name: string) => `${uid}-${name}`;
  // TDS sections (accounting): none for a company without it, so the picker stays hidden.
  const tdsSections = (useTdsOverview({ quiet: true }).data?.sections ?? []).filter((s) => s.isActive || s.id === form.tdsSectionId);

  useEffect(() => {
    if (!postalLookup.data) return;
    setForm((prev) => mergeSupplierPostalLookup(prev, postalLookup.data));
  }, [postalLookup.data, setForm]);

  return (
    <>
      <div className="space-y-3">
        <h3 className="text-sm font-semibold">Company information</h3>
        <div className={rows ? 'form-rows' : 'grid gap-4 md:grid-cols-2'}>
          <div className={rows ? 'fr-lg' : 'space-y-2'}>
            <Label htmlFor={fid('name')}>Supplier name *</Label>
            <Input
              id={fid('name')}
              required
              value={form.supplierName}
              onChange={(e) => setForm((p) => ({ ...p, supplierName: e.target.value }))}
            />
          </div>
          <div className={rows ? 'fr-sm' : 'space-y-2'}>
            <Label htmlFor={fid('code')}>Supplier code</Label>
            <Input
              id={fid('code')}
              value={form.supplierCode}
              onChange={(e) => setForm((p) => ({ ...p, supplierCode: e.target.value }))}
              placeholder={codeHint ?? 'Auto-generated if empty'}
            />
          </div>
          <div className={rows ? 'fr-md' : 'space-y-2'}>
            <Label htmlFor={fid('company')}>Company</Label>
            <Select
              value={form.companyId || '__none__'}
              onValueChange={(v) => setForm((p) => ({ ...p, companyId: v === '__none__' ? '' : v }))}
            >
              <SelectTrigger id={fid('company')}>
                <SelectValue placeholder="Optional" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__none__">None</SelectItem>
                {companies.map((c) => (
                  <SelectItem key={c.id} value={c.id}>
                    {c.companyName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
            <div className={rows ? 'fr-pair' : 'contents'}>
            <div className={rows ? 'fr-md' : 'space-y-2'}>
              <Label htmlFor={fid('gstin')}>GSTIN</Label>
              <Input id={fid('gstin')} value={form.taxId} onChange={(e) => setForm((p) => ({ ...p, taxId: e.target.value }))} />
              <GstinCheck
                gstin={form.taxId}
                onUse={(d) =>
                  setForm((p) => ({
                    ...p,
                    supplierName: p.supplierName.trim() ? p.supplierName : d.tradeName ?? d.legalName,
                    vatNumber: p.vatNumber.trim() ? p.vatNumber : d.gstin.slice(2, 12),
                    street: d.address ?? p.street,
                    city: d.city ?? p.city,
                    state: gstStateNameOf(d.stateCode) ?? p.state,
                    postalCode: d.pincode ?? p.postalCode,
                  }))
                }
              />
            </div>
            <div className={rows ? 'fr-sm' : 'space-y-2'}>
              <Label htmlFor={fid('pan')}>PAN</Label>
              <Input
                id={fid('pan')}
                value={form.vatNumber}
                onChange={(e) => setForm((p) => ({ ...p, vatNumber: e.target.value }))}
              />
            </div>
            </div>
            {tdsSections.length ? (
              <div className={rows ? 'fr-md' : 'space-y-2'}>
                <Label htmlFor="supplier-tds-section">TDS section</Label>
                <Select
                  value={form.tdsSectionId || '__none__'}
                  onValueChange={(v) => setForm((p) => ({ ...p, tdsSectionId: v === '__none__' ? '' : v }))}
                >
                  <SelectTrigger id="supplier-tds-section">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__none__">None: no TDS on their bills</SelectItem>
                    {tdsSections.map((s) => (
                      <SelectItem key={s.id} value={s.id}>
                        {s.code} {s.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <p className="text-xs text-muted-foreground">TDS is worked out on each of their bills (rates and thresholds in Accounting, TDS).</p>
              </div>
            ) : null}
          <div className={rows ? 'fr-sm' : 'space-y-2'}>
            <Label htmlFor={fid('rating')}>Rating</Label>
            <Select
              value={String(form.rating)}
              onValueChange={(v) => setForm((p) => ({ ...p, rating: Number(v) }))}
            >
              <SelectTrigger id={fid('rating')}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[5, 4, 3, 2, 1].map((n) => (
                  <SelectItem key={n} value={String(n)}>
                    {n} stars
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className={rows ? 'fr-lg' : 'space-y-2 md:col-span-2'}>
            <Label htmlFor={fid('categories')}>Supply categories (comma separated)</Label>
            <Input
              id={fid('categories')}
              value={form.categories}
              onChange={(e) => setForm((p) => ({ ...p, categories: e.target.value }))}
            />
          </div>
        </div>
      </div>

      <div className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-semibold">Contact details</h3>
        <div className={rows ? 'form-rows' : 'grid gap-4 md:grid-cols-3'}>
          <div className={rows ? 'fr-md' : 'space-y-2'}>
            <Label htmlFor={fid('contact')}>Contact person *</Label>
            <Input
              id={fid('contact')}
              required
              value={form.contactPerson}
              onChange={(e) => setForm((p) => ({ ...p, contactPerson: e.target.value }))}
            />
          </div>
            <div className={rows ? 'fr-pair' : 'contents'}>
            <div className={rows ? 'fr-md' : 'space-y-2'}>
              <Label htmlFor={fid('email')}>Email *</Label>
              <Input
                id={fid('email')}
                required
                type="email"
                value={form.email}
                onChange={(e) => setForm((p) => ({ ...p, email: e.target.value }))}
              />
            </div>
            <div className={rows ? 'fr-sm' : 'space-y-2'}>
              <Label htmlFor={fid('phone')}>Phone *</Label>
              <Input id={fid('phone')} required type="tel" value={form.phone} onChange={(e) => setForm((p) => ({ ...p, phone: e.target.value }))} />
            </div>
            </div>
        </div>
      </div>

      <div className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-semibold">Address</h3>
        <div className={rows ? 'form-rows' : 'grid gap-4 md:grid-cols-2'}>
          <div className={rows ? 'fr-xl' : 'space-y-2 md:col-span-2'}>
            <Label htmlFor={fid('street')}>Street address</Label>
            <Input id={fid('street')} value={form.street} onChange={(e) => setForm((p) => ({ ...p, street: e.target.value }))} />
          </div>
            <div className={rows ? 'fr-pair' : 'contents'}>
            <div className={rows ? 'fr-sm' : 'space-y-2'}>
              <Label htmlFor={fid('postal')}>ZIP / postal code</Label>
              <Input
                id={fid('postal')}
                value={form.postalCode}
                inputMode="numeric"
                maxLength={6}
                onChange={(e) =>
                  setForm((p) => ({ ...p, postalCode: normalizePostalCodeInput(e.target.value) }))
                }
              />
              <p className="text-xs text-muted-foreground">
                {postalLookup.isFetching
                  ? 'Fetching city from postal code...'
                  : postalLookup.data
                    ? `Auto-filled ${postalLookup.data.city}, ${postalLookup.data.state}.`
                    : postalLookup.errorMessage
                      ? postalLookup.errorMessage
                      : 'Enter a 6-digit postal code to auto-fill city and state.'}
              </p>
            </div>
            <div className={rows ? 'fr-md' : 'space-y-2'}>
              <Label htmlFor={fid('city')}>City</Label>
              <Input id={fid('city')} value={form.city} onChange={(e) => setForm((p) => ({ ...p, city: e.target.value }))} />
            </div>
            </div>
            <div className={rows ? 'fr-pair' : 'contents'}>
            <div className={rows ? 'fr-md' : 'space-y-2'}>
              <Label htmlFor="supplier-state">State / province</Label>
              <GstStateInput id="supplier-state" value={form.state} taxId={form.taxId} onChange={(state) => setForm((p) => ({ ...p, state }))} />
            </div>
            <div className={rows ? 'fr-sm' : 'space-y-2'}>
              <Label htmlFor={fid('country')}>Country</Label>
              <Input id={fid('country')} value={form.country} onChange={(e) => setForm((p) => ({ ...p, country: e.target.value }))} />
            </div>
            </div>
        </div>
      </div>

      <div className="space-y-3 border-t pt-4">
        <h3 className="text-sm font-semibold">Payment & banking</h3>
        <div className={rows ? 'form-rows' : 'grid gap-4 md:grid-cols-2'}>
          <div className={rows ? 'fr-md' : 'space-y-2'}>
            <Label htmlFor={fid('terms')}>Payment terms</Label>
            <Input
              id={fid('terms')}
              value={form.paymentTerms}
              onChange={(e) => setForm((p) => ({ ...p, paymentTerms: e.target.value }))}
            />
          </div>
          <div className={rows ? 'fr-md' : 'space-y-2'}>
            <Label htmlFor={fid('bank')}>Bank name</Label>
            <Input id={fid('bank')} value={form.bankName} onChange={(e) => setForm((p) => ({ ...p, bankName: e.target.value }))} />
          </div>
            <div className={rows ? 'fr-pair' : 'contents'}>
            <div className={rows ? 'fr-md' : 'space-y-2'}>
              <Label htmlFor={fid('account')}>Account number</Label>
              <Input
                id={fid('account')}
                value={form.accountNumber}
                onChange={(e) => setForm((p) => ({ ...p, accountNumber: e.target.value }))}
              />
            </div>
            <div className={rows ? 'fr-sm' : 'space-y-2'}>
              <Label htmlFor={fid('routing')}>Routing / SWIFT</Label>
              <Input
                id={fid('routing')}
                value={form.routingNumber}
                onChange={(e) => setForm((p) => ({ ...p, routingNumber: e.target.value }))}
              />
            </div>
            </div>
          <div className={rows ? 'fr-md' : 'space-y-2'}>
            <Label htmlFor={fid('iban')}>IBAN</Label>
            <Input id={fid('iban')} value={form.iban} onChange={(e) => setForm((p) => ({ ...p, iban: e.target.value }))} />
          </div>
        </div>
      </div>
    </>
  );
}

const csvColumns: CsvColumn<Supplier>[] = [
  { header: 'Supplier Name', value: (s) => s.supplierName },
  { header: 'Code', value: (s) => s.supplierCode },
  { header: 'Contact', value: (s) => s.contactPerson },
  { header: 'Email', value: (s) => s.email },
  { header: 'Phone', value: (s) => s.phone },
  { header: 'GSTIN', value: (s) => s.taxId },
  { header: 'PAN', value: (s) => s.vatNumber },
  { header: 'Rating', value: (s) => s.rating },
  { header: 'Status', value: (s) => (s.isActive ? 'Active' : 'Inactive') },
];

function SuppliersCreateView() {
  const navigate = useNavigate();
  const { data: companies = [] } = useCompanies();
  const createSupplier = useCreateSupplier();
  const { pulseClass, triggerPulse } = useSuccessPulse();
  const [createForm, setCreateForm] = useState(emptyForm);
  const customFieldForm = useCustomFieldForm('suppliers');
  // The entries are kept as a draft on this device until the supplier is created.
  const draft = useFormDraft('supplier', { form: createForm, custom: customFieldForm.values }, (saved) => {
    setCreateForm({ ...emptyForm(), ...saved.form });
    for (const [key, value] of Object.entries(saved.custom ?? {})) customFieldForm.setValue(key, value);
  });

  const validateForm = (form: SupplierFormState) => {
    if (!form.supplierName.trim()) {
      toast.error('Supplier name is required');
      return false;
    }
    if (!form.contactPerson.trim() || !form.email.trim() || !form.phone.trim()) {
      toast.error('Contact person, email, and phone are required');
      return false;
    }
    return true;
  };

  const onCreate = async () => {
    if (!validateForm(createForm) || !customFieldForm.validate()) return;
    try {
      await createSupplier.mutateAsync({ ...formToPayload(createForm), isActive: true, ...customFieldForm.payload() });
      draft.clear();
      triggerPulse();
      showActionSuccess({ message: 'Supplier created successfully' });
      navigate('/suppliers');
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error
          ?.message ?? 'Failed to create supplier';
      toast.error(msg);
    }
  };

  return (
    <CreatePageLayout
      title="Add supplier"
      description="Register a new supplier with contact and payment details"
      backTo="/suppliers"
    >
      {/* The page title already says "Add Supplier", so the card has no title of its own. */}
      <Card className={cn(pulseClass)}>
        <CardContent className="space-y-3 p-4" {...draft.bind}>
          <DraftNotice draft={draft} />
          <SupplierFormFields
            form={createForm}
            setForm={setCreateForm}
            companies={companies}
            codeHint="Leave blank to auto-generate (e.g. SUP-0001)"
            rows
          />
          <CustomFieldsSection form={customFieldForm} />
          <Button
            onClick={onCreate}
            loading={createSupplier.isPending}
            loadingLabel="Creating…"
          >
            Create Supplier
          </Button>
        </CardContent>
      </Card>
    </CreatePageLayout>
  );
}

function SuppliersListView() {
  const navigate = useNavigate();
  const [recordParams, setRecordParams] = useSearchParams();
  const customFieldFilters = useCustomFieldFilters('suppliers');
  const { data: allSuppliers = [], isLoading } = useSuppliers(undefined, customFieldFilters.param);
  const { data: companies = [] } = useCompanies();
  const updateSupplier = useUpdateSupplier();
  const requestDeletion = useRequestSupplierDeletion();

  const [search, setSearch] = useState(() => recordParams.get('search') ?? '');
  useEffect(() => { setSearch(recordParams.get('search') ?? ''); }, [recordParams]);
  const debouncedSearch = useDebouncedValue(search, 300);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [editingSupplier, setEditingSupplier] = useState<Supplier | null>(null);
  const customFieldForm = useCustomFieldForm('suppliers');
  const [viewSupplier, setViewSupplier] = useState<Supplier | null>(null);
  const [editForm, setEditForm] = useState(emptyForm);
  const [editSheetOpen, setEditSheetOpen] = useState(false);
  const [viewSheetOpen, setViewSheetOpen] = useState(false);
  const linkedSupplier = useSupplier(recordParams.get('record') ?? '');
  useEffect(() => { if (linkedSupplier.data) { setViewSupplier(linkedSupplier.data); setViewSheetOpen(true); } }, [linkedSupplier.data]);
  useEffect(() => { if (linkedSupplier.isError) toast.error('This supplier is unavailable or you do not have access.'); }, [linkedSupplier.isError]);
  const [deleteTarget, setDeleteTarget] = useState<Supplier | null>(null);

  const deletionImpact = useSupplierDeletionImpact(deleteTarget?.id ?? null);

  const stats = useMemo(() => {
    const active = allSuppliers.filter((s) => s.isActive).length;
    return {
      total: allSuppliers.length,
      active,
      inactive: allSuppliers.length - active,
    };
  }, [allSuppliers]);

  const filteredSuppliers = useMemo(() => {
    const term = debouncedSearch.trim().toLowerCase();
    return allSuppliers.filter((s) => {
      if (statusFilter === 'active' && !s.isActive) return false;
      if (statusFilter === 'inactive' && s.isActive) return false;
      if (!term) return true;
      const hay = [
        s.supplierName,
        s.supplierCode,
        s.contactPerson,
        s.email,
        s.phone,
      ]
        .filter(Boolean)
        .join(' ')
        .toLowerCase();
      return hay.includes(term);
    });
  }, [allSuppliers, debouncedSearch, statusFilter]);

  const isSearchPending = search !== debouncedSearch;

  const validateForm = (form: SupplierFormState) => {
    if (!form.supplierName.trim()) {
      toast.error('Supplier name is required');
      return false;
    }
    if (!form.contactPerson.trim() || !form.email.trim() || !form.phone.trim()) {
      toast.error('Contact person, email, and phone are required');
      return false;
    }
    return true;
  };

  const openEdit = (supplier: Supplier) => {
    setEditingSupplier(supplier);
    setEditForm(formFromSupplier(supplier));
    customFieldForm.reset(supplier);
    setEditSheetOpen(true);
  };

  const openView = (supplier: Supplier) => {
    setViewSupplier(supplier);
    setViewSheetOpen(true);
  };

  const onUpdate = async () => {
    if (!editingSupplier) return;
    if (!validateForm(editForm) || !customFieldForm.validate()) return;
    try {
      await updateSupplier.mutateAsync({
        id: editingSupplier.id,
        ...formToUpdatePayload(editForm),
        ...customFieldForm.payload(),
      });
      setEditSheetOpen(false);
      setEditingSupplier(null);
      toast.success('Supplier updated successfully');
    } catch (err: unknown) {
      if (customFieldForm.showApiErrors(err)) return;
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error
          ?.message ?? 'Failed to update supplier';
      toast.error(msg);
    }
  };

  const onRequestDeletion = async () => {
    if (!deleteTarget) return;
    try {
      const result = await requestDeletion.mutateAsync(deleteTarget.id);
      toast.success(result.message);
      setDeleteTarget(null);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error
          ?.message ?? 'Failed to request supplier deletion';
      toast.error(msg);
    }
  };

  const exportCsv = () => {
    if (!checkExportAllowed()) return;
    downloadCsv('suppliers.csv', toCsv(filteredSuppliers, csvColumns));
    toast.success('CSV exported');
  };

  return (
    <>
      <div className="space-y-6">
        <PageHeader
          title="Suppliers"
          description={`${stats.total} registered supplier${stats.total === 1 ? '' : 's'}`}
        >
          <Button variant="outline" size="sm" onClick={exportCsv}>
            <Download className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button
            size="sm"
            className="shadow-md"
            onClick={() => navigate('/suppliers/new')}
          >
            <Plus className="mr-2 h-4 w-4" />
            Add Supplier
          </Button>
        </PageHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          <KpiCard
            label="Total suppliers"
            value={stats.total}
            accent="bg-primary"
            icon={<Building2 className="h-5 w-5 text-primary" />}
          />
          <KpiCard
            label="Active"
            value={stats.active}
            accent="bg-emerald-500"
            icon={<CheckCircle2 className="h-5 w-5 text-emerald-600 dark:text-emerald-400" />}
          />
          <KpiCard
            label="Inactive"
            value={stats.inactive}
            accent="bg-amber-500"
            icon={<AlertTriangle className="h-5 w-5 text-amber-600 dark:text-amber-400" />}
          />
        </div>

        <Card className="border-border/90 shadow-xs">
          <CardContent className="space-y-4 p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
              <SearchInput
                placeholder="Search by name, code or contact…"
                value={search}
                onChange={setSearch}
                isSearching={isSearchPending || isLoading}
                showNoResults={
                  !isLoading &&
                  !isSearchPending &&
                  search.trim().length > 0 &&
                  filteredSuppliers.length === 0
                }
                noResultsMessage="No suppliers match your search."
                className="max-w-md flex-1"
              />
              <CustomFieldFilters fields={customFieldFilters.fields} values={customFieldFilters.values} onChange={customFieldFilters.change} />
              <div className="flex items-center gap-2 sm:w-44">
                <Label htmlFor="supplier-status-filter" className="shrink-0 text-xs text-muted-foreground">Status</Label>
                <Select
                  value={statusFilter}
                  onValueChange={(v) => setStatusFilter(v as StatusFilter)}
                >
                  <SelectTrigger id="supplier-status-filter" className="h-9">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All</SelectItem>
                    <SelectItem value="active">Active</SelectItem>
                    <SelectItem value="inactive">Inactive</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="relative overflow-x-auto rounded-lg border">
              {isLoading ? (
                <div className="p-4">
                  <LoadingSkeleton rows={8} cols={10} />
                </div>
              ) : filteredSuppliers.length === 0 ? (
                <EmptyState
                  icon={Truck}
                  title={search.trim() || statusFilter !== 'all' ? 'No suppliers match your filters' : 'No suppliers yet'}
                  description={
                    search.trim() || statusFilter !== 'all'
                      ? 'Try a different search term or status filter.'
                      : 'Onboard your first vendor to start procurement.'
                  }
                  action={
                    !search.trim() && statusFilter === 'all' ? (
                      <Button onClick={() => navigate('/suppliers/new')}>
                        <Plus className="mr-2 h-4 w-4" />
                        Add Supplier
                      </Button>
                    ) : undefined
                  }
                />
              ) : (
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/80">
                    <TableHead className="text-xs font-semibold uppercase tracking-wide">
                      Supplier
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
                      Rating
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
                  {filteredSuppliers.map((s) => (
                      <TableRow key={s.id} className="hover:bg-muted/50">
                        <TableCell className="min-w-[12rem]">
                          <div className="flex items-center gap-3">
                            <div
                              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold text-primary"
                              aria-hidden
                            >
                              {supplierInitials(s.supplierName)}
                            </div>
                            <span className="font-semibold text-foreground">{s.supplierName}</span>
                          </div>
                        </TableCell>
                        <TableCell>
                          <span className="inline-flex whitespace-nowrap rounded-md bg-muted px-2 py-0.5 font-mono text-xs font-medium text-foreground">
                            {s.supplierCode || '—'}
                          </span>
                        </TableCell>
                        <TableCell className="text-foreground">{s.contactPerson || '—'}</TableCell>
                        <TableCell>
                          {s.email ? (
                            <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                              <Mail className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              <span className="max-w-[150px] truncate" title={s.email}>{s.email}</span>
                            </span>
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell>
                          {s.phone ? (
                            <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-sm text-muted-foreground">
                              <Phone className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                              {s.phone}
                            </span>
                          ) : (
                            '—'
                          )}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-foreground">
                          {s.taxId || '—'}
                        </TableCell>
                        <TableCell className="font-mono text-xs text-foreground">
                          {s.vatNumber || '—'}
                        </TableCell>
                        <TableCell>
                          <StarRating value={s.rating} />
                        </TableCell>
                        <TableCell>
                          <span
                            className={cn(
                              'inline-flex rounded-full px-2.5 py-0.5 text-xs font-medium',
                              s.isActive
                                ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                                : 'bg-muted text-muted-foreground',
                            )}
                          >
                            {s.isActive ? 'Active' : 'Inactive'}
                          </span>
                        </TableCell>
                        <CustomFieldCells fields={customFieldFilters.fields} values={s.customFields} />
                        <TableCell>
                          <div className="flex justify-end gap-0.5">
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="View"
                              aria-label={`View ${s.supplierName}`}
                              onClick={() => openView(s)}
                            >
                              <Eye className="h-4 w-4" />
                            </Button>
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8"
                              title="Edit"
                              aria-label={`Edit ${s.supplierName}`}
                              onClick={() => openEdit(s)}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                            {/* The One Time Supplier record stays: one-time purchase orders are booked to it. */}
                            {isOneTimeSupplier(s) ? null : (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-destructive hover:bg-destructive/10 hover:text-destructive"
                              title="Delete"
                              aria-label={`Delete ${s.supplierName}`}
                              onClick={() => setDeleteTarget(s)}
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
      </div>

      <Sheet open={editSheetOpen} onOpenChange={setEditSheetOpen}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>Edit supplier</SheetTitle>
            <SheetDescription>
              {editingSupplier ? `Update ${editingSupplier.supplierName}` : 'Update supplier details'}
            </SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-5">
            <SupplierFormFields form={editForm} setForm={setEditForm} companies={companies} />
            <CustomFieldsSection form={customFieldForm} />
            <div className="flex gap-3 border-t pt-4">
              <Button variant="outline" className="flex-1" onClick={() => setEditSheetOpen(false)}>
                Cancel
              </Button>
              <Button
                className="flex-1"
                onClick={onUpdate}
                disabled={updateSupplier.isPending}
              >
                {updateSupplier.isPending ? 'Saving…' : 'Save changes'}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <Sheet open={viewSheetOpen} onOpenChange={(open) => { setViewSheetOpen(open); if (!open) setRecordParams(params => { params.delete('record'); return params; }, { replace: true }); }}>
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-lg">
          <SheetHeader>
            <SheetTitle>{viewSupplier?.supplierName}</SheetTitle>
            <SheetDescription>{viewSupplier?.supplierCode}</SheetDescription>
          </SheetHeader>
          {viewSupplier && (
            <div className="mt-6 space-y-4 text-sm">
              <div className="flex items-center gap-3">
                <div className="flex h-12 w-12 items-center justify-center rounded-full bg-muted text-sm font-bold text-primary" aria-hidden>
                  {supplierInitials(viewSupplier.supplierName)}
                </div>
                <div>
                  <StarRating value={viewSupplier.rating} />
                  <span
                    className={cn(
                      'mt-1 inline-flex rounded-full px-2 py-0.5 text-xs font-medium',
                      viewSupplier.isActive
                        ? 'bg-emerald-100 dark:bg-emerald-500/15 text-emerald-800 dark:text-emerald-300'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {viewSupplier.isActive ? 'Active' : 'Inactive'}
                  </span>
                </div>
              </div>
              <dl className="grid gap-3">
                {[
                  ['Contact', viewSupplier.contactPerson],
                  ['Email', viewSupplier.email],
                  ['Phone', viewSupplier.phone],
                  ['GSTIN', viewSupplier.taxId],
                  ['PAN', viewSupplier.vatNumber],
                  ['Payment terms', viewSupplier.paymentTerms],
                  ['Address', [viewSupplier.street, viewSupplier.city, viewSupplier.country].filter(Boolean).join(', ')],
                ].map(([label, val]) => (
                  <div key={String(label)}>
                    <dt className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      {label}
                    </dt>
                    <dd className="mt-0.5 text-foreground">{val || '—'}</dd>
                  </div>
                ))}
              </dl>
              {isOneTimeSupplier(viewSupplier) ? <OneTimeSuppliersPanel supplierId={viewSupplier.id} /> : null}
              <PartyFinancePanel kind="supplier" partyId={viewSupplier.id} />
              <PartyBookPanel kind="supplier" partyId={viewSupplier.id} />
              <CustomFieldValuesList fields={customFieldFilters.fields} values={viewSupplier.customFields} />
              <Button variant="outline" className="w-full" onClick={() => {
                setViewSheetOpen(false);
                openEdit(viewSupplier);
              }}>
                <Pencil className="mr-2 h-4 w-4" />
                Edit supplier
              </Button>
            </div>
          )}
        </SheetContent>
      </Sheet>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        onOpenChange={(open) => !open && setDeleteTarget(null)}
        title="Delete supplier?"
        description={
          deleteTarget ? (
            <span className="block space-y-3 text-left text-sm">
              <span className="block text-muted-foreground">
                An email will be sent to the admin to confirm deletion of{' '}
                <strong>{deleteTarget.supplierName}</strong>. The supplier is not removed until the
                link in that email is opened.
              </span>
              {deletionImpact.isLoading ? (
                <span className="block text-muted-foreground">Loading linked records…</span>
              ) : deletionImpact.data ? (
                <span className="block rounded-md border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 p-3 text-amber-950 dark:text-amber-300">
                  <span className="font-medium">Linked records (kept in history):</span>
                  <ul className="mt-2 list-inside list-disc space-y-0.5">
                    <li>{deletionImpact.data.counts.rfqInvitations} RFQ invitation(s)</li>
                    <li>{deletionImpact.data.counts.quotations} quotation(s)</li>
                    <li>{deletionImpact.data.counts.contracts} contract(s)</li>
                    <li>{deletionImpact.data.counts.purchaseOrders} purchase order(s)</li>
                  </ul>
                </span>
              ) : null}
            </span>
          ) : (
            ''
          )
        }
        confirmLabel="Send confirmation email"
        variant="destructive"
        onConfirm={onRequestDeletion}
        loading={requestDeletion.isPending}
      />
    </>
  );
}

export function SuppliersPage({ createOnly = false }: { createOnly?: boolean }) {
  return (
    <AppLayout active="Suppliers">
      {createOnly ? <SuppliersCreateView /> : <SuppliersListView />}
    </AppLayout>
  );
}
