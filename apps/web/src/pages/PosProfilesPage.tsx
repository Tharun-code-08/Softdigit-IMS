import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { paymentMethodLabel, usePaymentModes } from '@/components/payments/PaymentMethodField';
import { caption, section, selectClass, td, th } from '@/components/pricing/pricing-ui';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useCustomers } from '@/hooks/use-customers';
import { useModuleUsable } from '@/hooks/use-module-config';
import { type PosProfile, type ReceiptFormat, STANDARD_POS_METHODS, useDeletePosProfile, usePosProfiles, useSavePosProfile } from '@/hooks/use-pos-profiles';
import { usePriceLists } from '@/hooks/use-pricing';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const FORMATS: { value: ReceiptFormat; label: string }[] = [
  { value: 'THERMAL_80', label: 'Thermal roll, 80 mm' },
  { value: 'THERMAL_58', label: 'Thermal roll, 58 mm' },
  { value: 'A4', label: 'A4 page' },
];
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

type Draft = { name: string; shopId: string; priceListId: string; methods: string[]; defaultCustomerId: string; receiptFormat: ReceiptFormat; receiptFooter: string; isDefault: boolean; isActive: boolean; requiresShift: boolean };
const emptyDraft = (shopId: string): Draft => ({ name: '', shopId, priceListId: '', methods: [], defaultCustomerId: '', receiptFormat: 'THERMAL_80', receiptFooter: '', isDefault: false, isActive: true, requiresShift: false });
const draftFrom = (p: PosProfile): Draft => ({
  name: p.name,
  shopId: p.shopId,
  priceListId: p.priceListId ?? '',
  methods: p.paymentMethods,
  defaultCustomerId: p.defaultCustomerId ?? '',
  receiptFormat: p.receiptFormat,
  receiptFooter: p.receiptFooter ?? '',
  isDefault: p.isDefault,
  isActive: p.isActive,
  requiresShift: !!p.requiresShift,
});

/**
 * B4a: till profiles. Each of a shop's tills sells from a price list (in place of the shop's), takes the
 * payment methods it names, sells to a default customer unless one is chosen, and prints receipts in its
 * format. Setting them up needs shop:write.
 */
export function PosProfilesPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'shop:write');
  const { data: profiles = [], isLoading } = usePosProfiles();
  const remove = useDeletePosProfile();
  const [editing, setEditing] = useState<PosProfile | null>(null);
  return (
    <AppLayout active="Point of sale">
      <div className="space-y-6">
        <PageHeader title="Till profiles" description="How each counter sells: its price list, the payments it takes, its default customer and its receipts">
          <Button variant="outline" asChild>
            <Link to="/pos">Back to the till</Link>
          </Button>
        </PageHeader>
        <section className={section} aria-labelledby="pos-profiles-heading">
          <h2 id="pos-profiles-heading" className="font-semibold">
            Tills
          </h2>
          <p className="text-sm text-muted-foreground">The till opens on the shop’s default profile; a cashier can switch tills, and the choice is remembered on that device.</p>
          {isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : profiles.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[44rem] text-sm" data-testid="pos-profiles">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className={th}>Till</th>
                    <th className={th}>Shop</th>
                    <th className={th}>Prices</th>
                    <th className={th}>Payments</th>
                    <th className={th}>Receipt</th>
                    <th className="py-2" />
                  </tr>
                </thead>
                <tbody>
                  {profiles.map((p) => (
                    <tr key={p.id} className={cn('border-b border-border/60 last:border-0', !p.isActive && 'text-muted-foreground')} data-testid={`pos-profile-${p.id}`}>
                      <td className={cn(td, 'font-medium')}>
                        {p.name}
                        {p.isDefault ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">Default</span> : null}
                        {!p.isActive ? <span className="ml-2 text-xs font-normal">(off)</span> : null}
                        {p.requiresShift ? <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[11px] font-normal">Shift needed</span> : null}
                      </td>
                      <td className={td}>{p.shop?.shopName}</td>
                      <td className={td}>{p.priceList?.name ?? 'The shop’s'}</td>
                      <td className={td}>{(p.paymentMethods.length ? p.paymentMethods : STANDARD_POS_METHODS).map(paymentMethodLabel).join(', ')}</td>
                      <td className={td}>{FORMATS.find((f) => f.value === p.receiptFormat)?.label}</td>
                      <td className="py-1.5 text-right align-top whitespace-nowrap">
                        {canEdit ? (
                          <>
                            <Button size="sm" variant="ghost" onClick={() => setEditing(p)}>
                              Edit
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              disabled={remove.isPending}
                              onClick={() => {
                                if (window.confirm(`Delete the till profile “${p.name}”? Sales already made keep their prices.`)) void remove.mutateAsync({ id: p.id }).then(() => toast.success('Till profile deleted'), fail('Could not delete the till profile'));
                              }}
                            >
                              Delete
                            </Button>
                          </>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">No till profiles yet. The till sells at the shop’s prices and takes the standard payment methods.</p>
          )}
        </section>
        {canEdit ? <ProfileForm key={editing?.id ?? 'new'} profile={editing} onDone={() => setEditing(null)} /> : null}
      </div>
    </AppLayout>
  );
}

function ProfileForm({ profile, onDone }: { profile: PosProfile | null; onDone: () => void }) {
  const user = useAuthStore((s) => s.user);
  const save = useSavePosProfile();
  const { data: shops = [] } = useShops();
  const pricingOn = useModuleUsable()('pricing');
  const { data: lists = [] } = usePriceLists();
  const { data: customers = [] } = useCustomers(undefined, { fetchAll: true });
  const modes = usePaymentModes('payments').data ?? [];
  const [draft, setDraft] = useState<Draft>(() => (profile ? draftFrom(profile) : emptyDraft(user?.shopId ?? '')));
  const [otherMethod, setOtherMethod] = useState('');
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  // Once the books are active a till takes their modes of payment (so the money posts to the right account).
  const offered = modes.length ? modes.map((m) => m.name) : [...new Set([...STANDARD_POS_METHODS, ...draft.methods])];
  const toggle = (m: string) => set('methods', draft.methods.includes(m) ? draft.methods.filter((x) => x !== m) : [...draft.methods, m]);
  const shopCustomers = customers.filter((c) => c.shopId === draft.shopId);
  const selling = lists.filter((l) => l.kind === 'SELLING' && l.isActive);
  const problem = !draft.name.trim() ? 'Name the till.' : !draft.shopId ? 'Choose the shop.' : null;
  const onSave = () => {
    save.mutate(
      {
        ...(profile ? { id: profile.id } : {}),
        name: draft.name.trim(),
        shopId: draft.shopId,
        priceListId: draft.priceListId || null,
        paymentMethods: draft.methods,
        defaultCustomerId: draft.defaultCustomerId || null,
        receiptFormat: draft.receiptFormat,
        receiptFooter: draft.receiptFooter.trim() || null,
        isDefault: draft.isDefault,
        isActive: draft.isActive,
        requiresShift: draft.requiresShift,
      },
      {
        onSuccess: () => {
          toast.success(profile ? 'Till profile saved' : 'Till profile added');
          setDraft(emptyDraft(user?.shopId ?? ''));
          onDone();
        },
        onError: fail('Could not save the till profile'),
      },
    );
  };
  return (
    <section className={section} aria-labelledby="pos-profile-form-heading" data-testid="pos-profile-form">
      <h2 id="pos-profile-form-heading" className="font-semibold">
        {profile ? `Edit “${profile.name}”` : 'Add a till'}
      </h2>
      <div className="grid gap-3 max-md:grid-cols-2 max-md:[&>*]:col-span-2 max-md:[&>:nth-child(-n+2)]:col-span-1 md:grid-cols-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Name</span>
          <Input aria-label="Till name" maxLength={80} value={draft.name} onChange={(e) => set('name', e.target.value)} placeholder="Counter 1" />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Shop</span>
          <select aria-label="Till shop" className={selectClass} value={draft.shopId} onChange={(e) => setDraft((d) => ({ ...d, shopId: e.target.value, defaultCustomerId: '' }))}>
            <option value="">Choose a shop…</option>
            {shops.map((s) => (
              <option key={s.id} value={s.id}>
                {s.shopName}
              </option>
            ))}
          </select>
        </label>
        {pricingOn ? (
          <label className="space-y-1 text-sm">
            <span className={caption}>Prices from</span>
            <select aria-label="Till price list" className={selectClass} value={draft.priceListId} onChange={(e) => set('priceListId', e.target.value)}>
              <option value="">The shop’s prices</option>
              {selling.map((l) => (
                <option key={l.id} value={l.id}>
                  {l.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="space-y-1 text-sm">
          <span className={caption}>Default customer</span>
          <select aria-label="Till default customer" className={selectClass} value={draft.defaultCustomerId} onChange={(e) => set('defaultCustomerId', e.target.value)}>
            <option value="">Walk-in customer</option>
            {shopCustomers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerName}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Receipt</span>
          <select aria-label="Till receipt format" className={selectClass} value={draft.receiptFormat} onChange={(e) => set('receiptFormat', e.target.value as ReceiptFormat)}>
            {FORMATS.map((f) => (
              <option key={f.value} value={f.value}>
                {f.label}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Receipt footer (optional)</span>
          <Input aria-label="Till receipt footer" maxLength={300} value={draft.receiptFooter} onChange={(e) => set('receiptFooter', e.target.value)} placeholder="Thank you, visit again" />
        </label>
      </div>
      <fieldset className="space-y-2">
        <legend className={caption}>Payments it takes {draft.methods.length ? '' : '(none ticked: the standard set)'}</legend>
        <div className="flex flex-wrap gap-3 text-sm max-md:grid max-md:grid-cols-2 max-md:gap-x-3 max-md:gap-y-1 max-md:[&>label]:min-h-10 max-md:[&>span]:col-span-2">
          {offered.map((m) => (
            <label key={m} className="flex items-center gap-2">
              <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.methods.includes(m)} onChange={() => toggle(m)} aria-label={`Takes ${paymentMethodLabel(m)}`} />
              {paymentMethodLabel(m)}
            </label>
          ))}
          {!modes.length ? (
            <span className="flex items-center gap-1">
              <Input aria-label="Another payment method" className="h-8 w-36 max-md:w-full" value={otherMethod} onChange={(e) => setOtherMethod(e.target.value)} placeholder="Another method" />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!otherMethod.trim()}
                onClick={() => {
                  if (!draft.methods.some((m) => m.toUpperCase() === otherMethod.trim().toUpperCase())) set('methods', [...draft.methods, otherMethod.trim()]);
                  setOtherMethod('');
                }}
              >
                Add
              </Button>
            </span>
          ) : null}
        </div>
      </fieldset>
      <div className="flex flex-wrap gap-4 text-sm max-md:gap-y-1 max-md:[&>label]:min-h-10">
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isDefault} onChange={(e) => set('isDefault', e.target.checked)} />
          The shop’s default till
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.isActive} onChange={(e) => set('isActive', e.target.checked)} />
          In use
        </label>
        <label className="flex items-center gap-2">
          <input type="checkbox" className="h-4 w-4 accent-primary" checked={draft.requiresShift} onChange={(e) => set('requiresShift', e.target.checked)} />
          Sales need an open shift
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-3 max-md:[&>button]:flex-1">
        <Button onClick={onSave} disabled={problem !== null || save.isPending}>
          {profile ? 'Save till' : 'Add till'}
        </Button>
        {profile ? (
          <Button variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        ) : null}
        {problem && draft.name ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
      </div>
    </section>
  );
}

export default PosProfilesPage;
