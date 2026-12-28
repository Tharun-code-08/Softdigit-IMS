import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { SearchInput } from '@/components/shared/search-input';
import { CommentOnCreate } from '@/components/comments/CommentOnCreate';
import { useCommentOnCreate } from '@/hooks/use-comment-on-create';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { useProductCategories } from '@/hooks/use-product-categories';
import { useProducts } from '@/hooks/use-products';
import { useShops } from '@/hooks/use-shops';
import { useApprovers, useCreateStocktake } from '@/hooks/use-stocktakes';
import { useUsers } from '@/hooks/use-users';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { fieldSize, fieldSurface } from '@/lib/field-styles';
import { useAuthStore } from '@/store/authStore';

const TYPES = [
  { value: 'FULL', label: 'Full count' },
  { value: 'CYCLE', label: 'Cycle count' },
  { value: 'SPOT', label: 'Spot count' },
];

const select = cn(fieldSurface, fieldSize, 'w-full');

export function NewStocktakePage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const shops = useShops();
  const users = useUsers();
  const create = useCreateStocktake();
  const comment = useCommentOnCreate('stocktakes');
  const { categoryNames } = useProductCategories();
  const [name, setName] = useState('');
  const [shopId, setShopId] = useState(user?.shopId ?? '');
  const [countType, setCountType] = useState('FULL');
  const [scope, setScope] = useState<'all' | 'category' | 'selected'>('all');
  const [category, setCategory] = useState('');
  const [picked, setPicked] = useState<Map<string, string>>(new Map());
  const [search, setSearch] = useState('');
  const [counter, setCounter] = useState(user?.id ?? '');
  const [approver, setApprover] = useState('');
  const [date, setDate] = useState('');
  const [remarks, setRemarks] = useState('');
  const approvers = useApprovers(shopId);
  const products = useProducts({ search, limit: 20 }, { enabled: scope === 'selected' });
  const found = (products.data?.items ?? []).slice(0, 20);
  // The approver may not be the person counting.
  const approverChoices = (approvers.data ?? []).filter((a) => a.id !== counter);
  const counters = (users.data ?? []).filter((u) => u.isActive !== false && u.id !== user?.id);

  function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!approver) return void toast.error('Choose who approves this count');
    if (scope === 'category' && !category) return void toast.error('Choose a category');
    if (scope === 'selected' && !picked.size) return void toast.error('Choose the products to count');
    create.mutate(
      {
        shopId,
        countType,
        approvalAssigneeId: approver,
        ...(name.trim() ? { name: name.trim() } : {}),
        ...(scope === 'category' ? { categoryFilter: category } : {}),
        ...(scope === 'selected' ? { productIds: [...picked.keys()] } : {}),
        ...(counter ? { assignedCounterIds: [counter] } : {}),
        ...(date ? { scheduledDate: date } : {}),
        ...(remarks.trim() ? { remarks: remarks.trim() } : {}),
      },
      {
        onSuccess: async (count) => {
          await comment.send(count.id);
          navigate(`/stocktakes/${count.id}`);
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not create the count')),
      },
    );
  }

  return (
    <AppLayout>
      <div className="mx-auto max-w-2xl space-y-6 max-md:space-y-4">
        <PageHeader title="New stock count" description="Nothing is held or changed until counting starts." className="m-head-inline">
          <Button variant="outline" asChild>
            <Link to="/stocktakes">Back<span className="max-md:sr-only"> to counts</span></Link>
          </Button>
        </PageHeader>
        <Card>
          <CardContent className="pt-6">
            <form className="space-y-4" onSubmit={submit}>
              <Field id="count-name" label="Name (optional)">
                <Input id="count-name" maxLength={120} placeholder="Month-end count" value={name} onChange={(e) => setName(e.target.value)} />
              </Field>
              <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 max-md:[&>*]:min-w-0 sm:grid-cols-2">
                <Field id="count-shop" label="Shop">
                  <select id="count-shop" className={select} value={shopId} onChange={(e) => { setShopId(e.target.value); setApprover(''); }}>
                    {(shops.data ?? []).map((s) => <option key={s.id} value={s.id}>{s.shopName}</option>)}
                  </select>
                </Field>
                <Field id="count-type" label="Count type">
                  <select id="count-type" className={select} value={countType} onChange={(e) => {
                    setCountType(e.target.value);
                    // A full count is every product; a spot count is chosen ones.
                    if (e.target.value === 'FULL') setScope('all');
                    if (e.target.value === 'SPOT') setScope('selected');
                  }}>
                    {TYPES.map((t) => <option key={t.value} value={t.value}>{t.label}</option>)}
                  </select>
                </Field>
              </div>
              <Field id="count-scope" label="Products">
                <select id="count-scope" className={select} value={scope} onChange={(e) => {
                  const next = e.target.value as typeof scope;
                  setScope(next);
                  if (next !== 'all' && countType === 'FULL') setCountType('CYCLE');
                }}>
                  <option value="all">All products</option>
                  <option value="category">One category</option>
                  <option value="selected">Selected products</option>
                </select>
              </Field>
              {scope === 'category' ? (
                <Field id="count-category" label="Category">
                  <select id="count-category" className={select} value={category} onChange={(e) => setCategory(e.target.value)}>
                    <option value="">Choose a category</option>
                    {categoryNames.map((c) => <option key={c} value={c}>{c}</option>)}
                  </select>
                </Field>
              ) : null}
              {scope === 'selected' ? (
                <div className="space-y-2 rounded-lg border p-3">
                  <SearchInput value={search} onChange={setSearch} placeholder="Find products to count…" />
                  <ul className="max-h-56 divide-y overflow-y-auto">
                    {found.map((p) => (
                      <li key={p.id}>
                        <label className="flex min-h-11 items-center gap-3 py-1 text-sm">
                          <input
                            type="checkbox"
                            checked={picked.has(p.id)}
                            onChange={(e) => setPicked((current) => { const next = new Map(current); if (e.target.checked) next.set(p.id, p.description); else next.delete(p.id); return next; })}
                          />
                          <span className="min-w-0 break-words">{p.description} <span className="font-mono text-xs text-muted-foreground">{p.productCode}</span></span>
                        </label>
                      </li>
                    ))}
                    {!found.length ? <li className="py-2 text-sm text-muted-foreground">{products.isLoading ? 'Loading…' : 'No product matches.'}</li> : null}
                  </ul>
                  <p className="text-xs text-muted-foreground" data-testid="picked-count">{picked.size} chosen{picked.size ? `: ${[...picked.values()].slice(0, 5).join(', ')}${picked.size > 5 ? '…' : ''}` : ''}</p>
                </div>
              ) : null}
              <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 max-md:[&>*]:min-w-0 sm:grid-cols-2">
                <Field id="count-counter" label="Counted by">
                  <select id="count-counter" className={select} value={counter} onChange={(e) => { setCounter(e.target.value); if (e.target.value === approver) setApprover(''); }}>
                    <option value={user?.id ?? ''}>Me</option>
                    {counters.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
                  </select>
                </Field>
                <Field id="count-approver" label="Approver">
                  <select id="count-approver" className={select} value={approver} onChange={(e) => setApprover(e.target.value)}>
                    <option value="">Choose approver</option>
                    {approverChoices.map((a) => <option key={a.id} value={a.id}>{a.name} · {a.role.replaceAll('_', ' ').toLowerCase()}</option>)}
                  </select>
                </Field>
              </div>
              {approvers.isSuccess && !approverChoices.length ? <p className="text-sm text-amber-700 dark:text-amber-400">No one else can approve counts for this shop. Give a colleague permission to change stock first.</p> : null}
              <Field id="count-date" label="Scheduled date (optional)">
                <Input id="count-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
              </Field>
              <Field id="count-remarks" label="Remarks (optional)">
                <Textarea id="count-remarks" maxLength={1000} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </Field>
              <CommentOnCreate comment={comment} />
              <div className="m-sticky-actions">
                <Button type="submit" className="w-full" disabled={create.isPending || comment.sending}>Create count</Button>
              </div>
            </form>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

function Field({ id, label, children }: { id: string; label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

export default NewStocktakePage;
