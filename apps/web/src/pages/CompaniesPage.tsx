import { useId, useMemo, useRef, useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import {
  Building2,
  CheckCircle2,
  Factory,
  Pencil,
  Plus,
  Trash2,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { cn } from '@/lib/cn';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import {
  useCompanies,
  useCreateCompany,
  useDeleteCompany,
  useUpdateCompany,
  type Company,
} from '@/hooks/use-companies';
import { useShops, type Shop } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAuthStore } from '@/store/authStore';

type CompanyFormState = {
  companyCode: string;
  companyName: string;
  address: string;
  isActive: boolean;
};

const emptyForm = (): CompanyFormState => ({
  companyCode: '',
  companyName: '',
  address: '',
  isActive: true,
});

function formFromCompany(c: Company): CompanyFormState {
  return {
    companyCode: c.companyCode ?? '',
    companyName: c.companyName ?? '',
    address: c.address ?? '',
    isActive: c.isActive,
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
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-bold tabular-nums leading-tight tracking-tight text-foreground">{value}</p>
          <p className="mt-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">{label}</p>
        </div>
        <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-muted ring-1 ring-border transition-transform duration-300 group-hover:scale-105">
          {icon}
        </span>
      </CardContent>
    </Card>
  );
}

function CompanyStatusBadge({ active }: { active: boolean }) {
  if (!active) {
    return (
      <span className="rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-muted-foreground">
        Inactive
      </span>
    );
  }
  return (
    <span className="rounded-full bg-emerald-50 dark:bg-emerald-500/10 px-2.5 py-0.5 text-xs font-medium text-emerald-800 dark:text-emerald-300">
      Active
    </span>
  );
}

type CompanyFormFieldsProps = {
  form: CompanyFormState;
  setForm: React.Dispatch<React.SetStateAction<CompanyFormState>>;
  codeDisabled?: boolean;
  firstFieldRef?: React.Ref<HTMLInputElement>;
};

function CompanyFormFields({ form, setForm, codeDisabled, firstFieldRef }: CompanyFormFieldsProps) {
  const id = useId();
  return (
    <div className="grid gap-4">
      <div className="space-y-2">
        <Label htmlFor={`${id}-code`}>Company Code</Label>
        <Input
          id={`${id}-code`}
          ref={firstFieldRef}
          value={form.companyCode}
          disabled={codeDisabled}
          placeholder="Auto-generated if empty"
          onChange={(e) => setForm((p) => ({ ...p, companyCode: e.target.value }))}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-name`}>Company Name *</Label>
        <Input
          id={`${id}-name`}
          value={form.companyName}
          onChange={(e) => setForm((p) => ({ ...p, companyName: e.target.value }))}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor={`${id}-address`}>Address</Label>
        <Input
          id={`${id}-address`}
          value={form.address}
          onChange={(e) => setForm((p) => ({ ...p, address: e.target.value }))}
        />
      </div>
      <div className="flex items-center gap-3 rounded-lg border border-border bg-muted/50 p-3">
        <Switch
          id={`${id}-active`}
          aria-describedby={`${id}-active-help`}
          checked={form.isActive}
          onCheckedChange={(checked) => setForm((p) => ({ ...p, isActive: checked }))}
        />
        <div>
          <Label htmlFor={`${id}-active`} className="cursor-pointer">Active</Label>
          <p id={`${id}-active-help`} className="text-xs text-muted-foreground">Inactive companies are hidden from new assignments</p>
        </div>
      </div>
    </div>
  );
}

type CompanyCardProps = {
  company: Company;
  plants: Shop[];
  onEdit: () => void;
  onDeactivate: () => void;
};

function CompanyCard({ company, plants, onEdit, onDeactivate }: CompanyCardProps) {
  const activePlants = plants.filter((p) => p.isActive);

  return (
    <Card className="flex flex-col border-border/90 shadow-xs">
      <CardContent className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-muted text-primary">
              <Building2 className="h-5 w-5" aria-hidden />
            </div>
            <div className="min-w-0">
              <p className="truncate font-semibold text-foreground">{company.companyName}</p>
              <span className="mt-1 inline-block rounded border border-border bg-muted px-2 py-0.5 font-mono text-xs text-muted-foreground">
                {company.companyCode}
              </span>
            </div>
          </div>
          <CompanyStatusBadge active={company.isActive} />
        </div>

        <div className="mt-4 text-sm text-muted-foreground">
          {company.address ? (
            <p className="leading-relaxed">{company.address}</p>
          ) : (
            <p className="text-muted-foreground">No address on file</p>
          )}
        </div>

        <div className="mt-4 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Locations ({activePlants.length})
          </p>
          {activePlants.length === 0 ? (
            <p className="mt-2 text-xs text-muted-foreground">No plants linked to this company</p>
          ) : (
            <ul className="mt-2 max-h-36 space-y-2 overflow-y-auto">
              {activePlants.map((plant) => (
                <li key={plant.id} className="flex gap-2 text-sm">
                  <Factory className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <p className="font-medium text-foreground">{plant.shopName}</p>
                    <p className="text-xs text-muted-foreground">{plant.shopNumber}</p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="mt-4 max-md:mt-3 flex items-center justify-end gap-1 border-t border-border pt-3 max-md:-mb-2 max-md:pt-2">
          <Button
            type="button"
            variant="ghost"
            size="icon"
            className="h-8 w-8 text-muted-foreground"
            aria-label={`Edit ${company.companyName}`}
            onClick={onEdit}
          >
            <Pencil className="h-4 w-4" />
          </Button>
          {company.isActive && (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="h-8 w-8 text-red-600 dark:text-red-400 hover:bg-red-50 hover:text-red-700 dark:hover:bg-red-500/10 dark:hover:text-red-300"
              aria-label={`Deactivate ${company.companyName}`}
              onClick={onDeactivate}
            >
              <Trash2 className="h-4 w-4" />
            </Button>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

export function CompaniesListView() {
  const navigate = useNavigate();
  const companyId = useAuthStore((s) => s.user?.companyId);
  const canCreateCompany = !companyId;
  const { data: companies = [], isLoading: companiesLoading } = useCompanies();
  const { data: shops = [], isLoading: shopsLoading } = useShops();
  const updateCompany = useUpdateCompany();
  const deactivateCompany = useDeleteCompany();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Company | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Company | null>(null);
  const [form, setForm] = useState(emptyForm());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const firstFieldRef = useRef<HTMLInputElement | null>(null);

  const plantsByCompany = useMemo(() => {
    const map = new Map<string, Shop[]>();
    for (const shop of shops) {
      if (!shop.companyId) continue;
      const list = map.get(shop.companyId) ?? [];
      list.push(shop);
      map.set(shop.companyId, list);
    }
    return map;
  }, [shops]);

  const stats = useMemo(() => {
    const total = companies.length;
    const active = companies.filter((c) => c.isActive).length;
    const plants = shops.filter((s) => s.isActive && s.companyId).length;
    return { total, active, plants };
  }, [companies, shops]);

  const resetForm = () => {
    setForm(emptyForm());
    setEditing(null);
  };

  const openEdit = (company: Company) => {
    setEditing(company);
    setForm(formFromCompany(company));
    setSheetOpen(true);
  };

  const onActivate = async (company: Company) => {
    try {
      await updateCompany.mutateAsync({ id: company.id, isActive: true });
      toast.success(`${company.companyName} activated`);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to activate company'));
    }
  };

  const onDeactivate = async () => {
    if (!deactivateTarget) return;
    try {
      await deactivateCompany.mutateAsync(deactivateTarget.id);
      toast.success(`${deactivateTarget.companyName} deactivated`);
      setDeactivateTarget(null);
      if (editing?.id === deactivateTarget.id) {
        setSheetOpen(false);
        resetForm();
      }
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to deactivate company'));
    }
  };

  const onSaveEdit = async () => {
    if (!editing) return;
    if (!form.companyName.trim()) {
      toast.error('Company name is required');
      return;
    }
    setIsSubmitting(true);
    try {
      await updateCompany.mutateAsync({
        id: editing.id,
        companyCode: form.companyCode.trim() || undefined,
        companyName: form.companyName.trim(),
        address: form.address.trim() || undefined,
        isActive: form.isActive,
      });
      toast.success('Company updated');
      setSheetOpen(false);
      resetForm();
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to update company'));
    } finally {
      setIsSubmitting(false);
    }
  };

  const isLoading = companiesLoading || shopsLoading;

  return (
    <div className="space-y-6">
      {/* Rendered inside Settings, which owns the page h1 — this is a section heading. */}
      <div className="flex flex-col gap-3 max-md:flex-row max-md:items-center max-md:justify-between sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <h2 className="text-lg font-semibold text-foreground sm:text-xl">Organisation</h2>
          <p className="mt-0.5 text-xs text-muted-foreground sm:text-sm">
            {canCreateCompany
              ? 'Legal entities and company master for plants and suppliers'
              : 'Your organisation profile (created when you signed up)'}
          </p>
        </div>
        {canCreateCompany ? (
          <Button className="w-full max-md:w-auto max-md:shrink-0 sm:w-auto" onClick={() => navigate('/companies/new')}>
            <Plus className="mr-2 h-4 w-4" />
            Add Organisation
          </Button>
        ) : null}
      </div>

      <div className="grid gap-3 max-md:grid-cols-2 sm:grid-cols-3">
        <KpiCard
          label="Total Organisations"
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
          label="Linked Locations"
          value={stats.plants}
          accent="bg-sky-500"
          icon={<Factory className="h-5 w-5 text-sky-600 dark:text-sky-400" />}
        />
      </div>

      {isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 6 }).map((_, i) => (
            <Skeleton key={i} className="h-56 rounded-xl" />
          ))}
        </div>
      ) : companies.length === 0 ? (
        <Card className="border-dashed border-border">
          <CardContent className="flex flex-col items-center justify-center py-16 text-center">
            <Building2 className="mb-3 h-12 w-12 text-muted-foreground/50" aria-hidden />
            <p className="font-medium text-foreground">No organisation found</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {canCreateCompany
                ? 'Add a company to group plants and suppliers under one legal entity.'
                : 'Your workspace company could not be loaded. Sign out and sign in again, or contact support.'}
            </p>
            {canCreateCompany ? (
              <Button
                className="mt-4"
                onClick={() => navigate('/companies/new')}
              >
                <Plus className="mr-2 h-4 w-4" />
                Add Organisation
              </Button>
            ) : null}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {companies.map((company) => (
            <CompanyCard
              key={company.id}
              company={company}
              plants={plantsByCompany.get(company.id) ?? []}
              onEdit={() => openEdit(company)}
              onDeactivate={() => setDeactivateTarget(company)}
            />
          ))}
        </div>
      )}

      <Sheet
        open={sheetOpen}
        onOpenChange={(open) => {
          setSheetOpen(open);
          if (!open) resetForm();
        }}
      >
        <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-md">
          <SheetHeader>
            <SheetTitle>Edit Organisation</SheetTitle>
            <SheetDescription>
              Update details for {editing?.companyName ?? 'this company'}
            </SheetDescription>
          </SheetHeader>
          <div className="mt-6 space-y-4">
            <CompanyFormFields form={form} setForm={setForm} firstFieldRef={firstFieldRef} />
            {editing && !editing.isActive && (
              <Button type="button" variant="outline" className="w-full" onClick={() => onActivate(editing)}>
                Activate organisation
              </Button>
            )}
            {editing?.isActive && (
              <Button
                type="button"
                variant="outline"
                className="w-full text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-500/10"
                onClick={() => {
                  setSheetOpen(false);
                  setDeactivateTarget(editing);
                }}
              >
                Deactivate organisation
              </Button>
            )}
            <div className="m-sticky-actions flex gap-2 pt-2">
              <Button
                type="button"
                variant="outline"
                className="flex-1"
                onClick={() => {
                  setSheetOpen(false);
                  resetForm();
                }}
              >
                Cancel
              </Button>
              <Button
                className="flex-1"
                onClick={onSaveEdit}
                disabled={isSubmitting}
              >
                {isSubmitting ? 'Saving…' : 'Save Changes'}
              </Button>
            </div>
          </div>
        </SheetContent>
      </Sheet>

      <AlertDialog open={!!deactivateTarget} onOpenChange={(open) => !open && setDeactivateTarget(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Deactivate organisation</AlertDialogTitle>
            <AlertDialogDescription>
              Deactivate{' '}
              <span className="font-medium text-foreground">{deactivateTarget?.companyName}</span>?
              Linked plants and suppliers remain in the system but this company will not be available
              for new assignments.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deactivateCompany.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              disabled={deactivateCompany.isPending}
              onClick={onDeactivate}
            >
              {deactivateCompany.isPending ? 'Deactivating…' : 'Deactivate'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}

function CompaniesCreateView() {
  const navigate = useNavigate();
  const createCompany = useCreateCompany();
  const [form, setForm] = useState(emptyForm());
  const [isSubmitting, setIsSubmitting] = useState(false);
  const firstFieldRef = useRef<HTMLInputElement | null>(null);

  const onCreate = async () => {
    if (!form.companyName.trim()) {
      toast.error('Company name is required');
      return;
    }
    setIsSubmitting(true);
    try {
      await createCompany.mutateAsync({
        companyCode: form.companyCode.trim() || undefined,
        companyName: form.companyName.trim(),
        address: form.address.trim() || undefined,
        isActive: form.isActive,
      });
      toast.success('Company created');
      navigate('/companies');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to create company'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="create-page-shell space-y-6 p-4 max-md:space-y-4 max-md:p-0 sm:p-6">
      <PageHeader title="Add Organisation" description="Create a legal entity for plants and suppliers" className="m-head-inline">
        <Button variant="outline" onClick={() => navigate('/companies')}>
          Back
        </Button>
      </PageHeader>
      <Card>
        <CardHeader>
          <CardTitle>Organisation details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <CompanyFormFields form={form} setForm={setForm} firstFieldRef={firstFieldRef} />
          <div className="m-sticky-actions">
            <Button
              onClick={onCreate}
              disabled={isSubmitting}
            >
              {isSubmitting ? 'Creating…' : 'Create Organisation'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

export function CompaniesPage({ createOnly = false }: { createOnly?: boolean }) {
  if (!createOnly) return <Navigate to="/settings?tab=organisation" replace />;
  return (
    <AppLayout active="Organisation">
      {createOnly ? <CompaniesCreateView /> : <CompaniesListView />}
    </AppLayout>
  );
}
