import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Plus } from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { StatusBadge } from '@/components/StatusBadge';
import { CreatePageLayout, PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useShops } from '@/hooks/use-shops';
import {
  useStorageLocations,
  useCreateStorageLocation,
  useDeleteStorageLocation,
  useUpdateStorageLocation,
} from '@/hooks/use-storage-locations';
import { cn } from '@/lib/cn';
import { getApiErrorMessage } from '@/lib/api-error';

const LOCATION_CODE_PATTERN = /^[A-Z0-9_-]{2,30}$/;

function normalizeLocationCode(value: string): string {
  return value.trim().toUpperCase();
}

type StorageLocationForm = {
  code: string;
  name: string;
  description: string;
};

const emptyForm = (): StorageLocationForm => ({
  code: '',
  name: '',
  description: '',
});

type StorageLocationFormFieldsProps = {
  shopId: string;
  onShopIdChange: (value: string) => void;
  shops: Array<{ id: string; shopName: string }>;
  form: StorageLocationForm;
  setForm: React.Dispatch<React.SetStateAction<StorageLocationForm>>;
};

function StorageLocationFormFields({
  shopId,
  onShopIdChange,
  shops,
  form,
  setForm,
}: StorageLocationFormFieldsProps) {
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="space-y-2 md:col-span-2">
        <Label htmlFor="storage-location-plant">Plant *</Label>
        <Select value={shopId} onValueChange={onShopIdChange}>
          <SelectTrigger id="storage-location-plant">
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
      <div className="space-y-2">
        <Label htmlFor="storage-location-code">Code *</Label>
        <Input
          id="storage-location-code"
          aria-describedby="storage-location-code-help"
          value={form.code}
          placeholder="SL-01"
          onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))}
          onBlur={() =>
            setForm((p) => ({
              ...p,
              code: p.code ? normalizeLocationCode(p.code) : p.code,
            }))
          }
        />
        <p id="storage-location-code-help" className="text-xs text-muted-foreground">
          Unique within each plant. The same code can exist on different plants.
        </p>
      </div>
      <div className="space-y-2">
        <Label htmlFor="storage-location-name">Name *</Label>
        <Input id="storage-location-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} />
      </div>
      <div className="space-y-2 md:col-span-2">
        <Label htmlFor="storage-location-description">Description</Label>
        <Input
          id="storage-location-description"
          value={form.description}
          onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
        />
      </div>
    </div>
  );
}

function StorageLocationsCreateView() {
  const navigate = useNavigate();
  const { data: shops = [] } = useShops();
  const createLocation = useCreateStorageLocation();
  const [shopId, setShopId] = useState('');
  const { data: plantLocations = [] } = useStorageLocations(shopId || undefined);
  const [form, setForm] = useState(emptyForm);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const onCreate = async () => {
    if (!shopId) {
      toast.error('Select a plant before adding a storage location');
      return;
    }
    const code = normalizeLocationCode(form.code);
    if (!code) {
      toast.error('Code is required');
      return;
    }
    if (!LOCATION_CODE_PATTERN.test(code)) {
      toast.error('Code must be 2–30 characters using letters, numbers, hyphens, or underscores only');
      return;
    }
    if (!form.name.trim()) {
      toast.error('Name is required');
      return;
    }
    const duplicate = plantLocations.some(
      (location) => normalizeLocationCode(location.code) === code,
    );
    if (duplicate) {
      toast.error(`Code "${code}" already exists for this plant. Choose a different code.`);
      return;
    }

    setIsSubmitting(true);
    try {
      await createLocation.mutateAsync({
        shopId,
        code,
        name: form.name.trim(),
        description: form.description.trim() || undefined,
        isActive: true,
      });
      toast.success('Storage location added');
      navigate('/storage-locations');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to add storage location'));
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <CreatePageLayout
      title="Add storage location"
      description="Create a storage area or bin for a plant"
      backTo="/storage-locations"
    >
      <Card>
        <CardHeader>
          <CardTitle>Location details</CardTitle>
        </CardHeader>
        <CardContent className="space-y-5">
          <StorageLocationFormFields
            shopId={shopId}
            onShopIdChange={setShopId}
            shops={shops}
            form={form}
            setForm={setForm}
          />
          <div className="m-sticky-actions">
            <Button onClick={onCreate} disabled={isSubmitting}>
              {isSubmitting ? 'Creating…' : 'Add storage area'}
            </Button>
          </div>
        </CardContent>
      </Card>
    </CreatePageLayout>
  );
}

function StorageLocationsListView() {
  const navigate = useNavigate();
  const { data: shops = [] } = useShops();
  const [shopId, setShopId] = useState<string>('');
  const { data: rows = [] } = useStorageLocations(shopId || undefined);
  const deactivateLocation = useDeleteStorageLocation();
  const updateLocation = useUpdateStorageLocation();
  const actionPending = deactivateLocation.isPending || updateLocation.isPending;

  const onDeactivate = async (id: string) => {
    try {
      await deactivateLocation.mutateAsync(id);
      toast.success('Storage location deactivated');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to deactivate location'));
    }
  };

  const onActivate = async (id: string) => {
    try {
      await updateLocation.mutateAsync({ id, isActive: true });
      toast.success('Storage location activated');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to activate location'));
    }
  };

  const shopNameById = new Map(shops.map((shop) => [shop.id, shop.shopName]));

  return (
    <div className="space-y-6">
      <PageHeader title="Storage locations" description="Manage plant-wise storage areas and bins.">
        <Button onClick={() => navigate('/storage-locations/new')}>
          <Plus className="mr-2 h-4 w-4" />
          Add storage area
        </Button>
      </PageHeader>

      <Card>
        <CardHeader>
          <CardTitle>Location List</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="max-w-sm space-y-2">
            <Label htmlFor="storage-location-filter">Filter by plant</Label>
            <Select value={shopId} onValueChange={setShopId}>
              <SelectTrigger id="storage-location-filter">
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
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Plant</TableHead>
                <TableHead>Code</TableHead>
                <TableHead data-mobile-cell="title">Name</TableHead>
                <TableHead>Description</TableHead>
                <TableHead>Status</TableHead>
                <TableHead data-mobile-cell="actions">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="py-8 text-center text-sm text-muted-foreground">
                    {shopId
                      ? 'No storage locations for this plant yet. Use Add storage area to create one.'
                      : 'No storage locations yet. Use Add storage area to create one.'}
                  </TableCell>
                </TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{r.shop?.shopName ?? shopNameById.get(r.shopId) ?? '—'}</TableCell>
                    <TableCell className="whitespace-nowrap font-mono text-sm">{r.code}</TableCell>
                    <TableCell>{r.name}</TableCell>
                    <TableCell>{r.description || '-'}</TableCell>
                    <TableCell>
                      <StatusBadge status={r.isActive ? 'Active' : 'Inactive'} />
                    </TableCell>
                    <TableCell>
                      {r.isActive ? (
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => onDeactivate(r.id)}
                          disabled={actionPending}
                        >
                          Deactivate
                        </Button>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          className={cn(
                            'border-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 hover:text-emerald-900 dark:border-emerald-500/30 dark:hover:bg-emerald-500/20 dark:hover:text-emerald-200',
                          )}
                          onClick={() => onActivate(r.id)}
                          disabled={actionPending}
                        >
                          Activate
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}

export function StorageLocationsPage({ createOnly = false }: { createOnly?: boolean }) {
  return (
    <AppLayout active="Storage Locations">
      {createOnly ? <StorageLocationsCreateView /> : <StorageLocationsListView />}
    </AppLayout>
  );
}
