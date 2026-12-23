import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { FileText, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';
import { mergeIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

type IntakeType = 'PURCHASE_BILL' | 'PAYMENT_RECEIPT' | 'VISITING_CARD';
type IntakeSettings = { enabled: boolean; allowCustomers: boolean; autoConfirmTypes: IntakeType[]; supportedTypes: IntakeType[] };
type Sender = { id: string; phoneNumber: string; kind: 'STAFF' | 'CUSTOMER'; userId: string | null; customerId: string | null; label: string | null; name: string | null };
type Option = { id: string; label: string };

const TYPE_LABEL: Record<IntakeType, string> = { PURCHASE_BILL: 'Purchase bills', PAYMENT_RECEIPT: 'Payment receipts', VISITING_CARD: 'Visiting cards' };
const selectClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';

/**
 * Settings › WhatsApp: photos of bills, receipts and visiting cards sent on WhatsApp are read and, once confirmed,
 * entered. Staff whose number is linked can send straight away; other numbers are mapped here.
 */
export function WhatsAppDocumentsIntakeCard({ canManage }: { canManage: boolean }) {
  const qc = useQueryClient();
  const settings = useQuery({
    queryKey: ['whatsapp-intake', 'settings'],
    queryFn: async () => apiData<IntakeSettings>(await api.get('/whatsapp-intake/settings')),
    retry: false,
  });
  const senders = useQuery({
    queryKey: ['whatsapp-intake', 'senders'],
    queryFn: async () => apiData<Sender[]>(await api.get('/whatsapp-intake/senders')),
    retry: false,
  });
  const [kind, setKind] = useState<'STAFF' | 'CUSTOMER'>('STAFF');
  const [phone, setPhone] = useState('');
  const [who, setWho] = useState('');
  const [search, setSearch] = useState('');
  const people = useQuery({
    queryKey: ['whatsapp-intake', 'people', kind, search],
    enabled: canManage,
    queryFn: async (): Promise<Option[]> => {
      if (kind === 'CUSTOMER') {
        const res = await api.get('/customers', { params: { search: search || undefined, take: 50 } });
        return ((res.data?.data ?? []) as Array<{ id: string; customerName: string }>).map((c) => ({ id: c.id, label: c.customerName }));
      }
      const raw = apiData<unknown>(await api.get('/users', { params: { search: search || undefined, limit: 100 } }));
      const rows = (Array.isArray(raw) ? raw : ((raw as { data?: unknown[]; items?: unknown[] }).data ?? (raw as { items?: unknown[] }).items ?? [])) as Array<{ id: string; name?: string | null; email: string }>;
      const term = search.trim().toLowerCase();
      return rows
        .map((u) => ({ id: u.id, label: u.name?.trim() || u.email }))
        .filter((o) => !term || o.label.toLowerCase().includes(term));
    },
  });

  const save = useOptimisticMutation({
    mutationFn: async (patch: Partial<Pick<IntakeSettings, 'enabled' | 'allowCustomers' | 'autoConfirmTypes'>>) => apiData<IntakeSettings>(await api.put('/whatsapp-intake/settings', patch)),
    optimistic: (patch) => mergeIn(['whatsapp-intake', 'settings'], patch),
    onSuccess: (data) => qc.setQueryData(['whatsapp-intake', 'settings'], data),
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save the setting.')),
  });
  const add = useMutation({
    mutationFn: async () => apiData<Sender>(await api.post('/whatsapp-intake/senders', { phoneNumber: phone, kind, ...(kind === 'STAFF' ? { userId: who } : { customerId: who }) })),
    onSuccess: () => {
      toast.success('Number added.');
      setPhone('');
      setWho('');
      void qc.invalidateQueries({ queryKey: ['whatsapp-intake', 'senders'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not add the number.')),
  });
  const remove = useOptimisticMutation({
    mutationFn: async (id: string) => api.delete(`/whatsapp-intake/senders/${id}`),
    optimistic: (id) => removeIn(['whatsapp-intake', 'senders'], id),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['whatsapp-intake', 'senders'] }),
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not remove the number.')),
  });

  const s = settings.data;
  const toggleAuto = (type: IntakeType, on: boolean) => {
    if (!s) return;
    save.mutate({ autoConfirmTypes: on ? [...new Set([...s.autoConfirmTypes, type])] : s.autoConfirmTypes.filter((t) => t !== type) });
  };

  return (
    <Card className="max-w-2xl" data-testid="whatsapp-intake-settings">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <FileText className="h-4 w-4" />
          Documents on WhatsApp
        </CardTitle>
        <CardDescription>
          Send a photo or PDF of a purchase bill, payment receipt or visiting card on WhatsApp. It is read, checked, and entered once you confirm. See them in the <Link to="/whatsapp-inbox" className="underline">WhatsApp Inbox</Link>.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {settings.isError ? <p role="alert" className="text-destructive">{getApiErrorMessage(settings.error, 'Could not load these settings.')}</p> : null}
        {s ? (
          <>
            <label className="flex items-center justify-between gap-3">
              <span>
                <span className="font-medium">Read documents sent on WhatsApp</span>
                <span className="block text-xs text-muted-foreground">On the SoftDigit number for staff who linked their phone above, and on your own business number for the numbers below.</span>
              </span>
              <Switch aria-label="Read documents sent on WhatsApp" checked={s.enabled} disabled={!canManage || save.isPending} onCheckedChange={(v) => save.mutate({ enabled: v })} />
            </label>
            <label className="flex items-center justify-between gap-3">
              <span>
                <span className="font-medium">Customers can send payment receipts</span>
                <span className="block text-xs text-muted-foreground">On your own business number, from customers with that WhatsApp number on record. Always checked by staff before anything is entered.</span>
              </span>
              <Switch aria-label="Customers can send payment receipts" checked={s.allowCustomers} disabled={!canManage || save.isPending} onCheckedChange={(v) => save.mutate({ allowCustomers: v })} />
            </label>
            <div>
              <p className="font-medium">Enter without asking</p>
              <p className="mb-2 text-xs text-muted-foreground">Off by default: the sender confirms every document. When on, a document of that type from staff is entered straight away, but only if everything was read and matched with no problems.</p>
              <div className="space-y-2">
                {s.supportedTypes.map((type) => (
                  <label key={type} className="flex items-center justify-between gap-3">
                    <span>{TYPE_LABEL[type] ?? type}</span>
                    <Switch aria-label={`Enter ${TYPE_LABEL[type] ?? type} without asking`} checked={s.autoConfirmTypes.includes(type)} disabled={!canManage || save.isPending} onCheckedChange={(v) => toggleAuto(type, v)} />
                  </label>
                ))}
              </div>
            </div>
          </>
        ) : null}

        <div>
          <p className="font-medium">Numbers that can send documents</p>
          <p className="mb-2 text-xs text-muted-foreground">Staff who linked their phone can always send. Add other staff numbers, or customers allowed to send payment receipts. Messages from any other number are ignored.</p>
          {senders.data?.length ? (
            <ul className="mb-3 divide-y rounded border">
              {senders.data.map((row) => (
                <li key={row.id} className="flex items-center justify-between gap-2 px-3 py-2">
                  <span>
                    +{row.phoneNumber} · {row.name ?? row.label ?? '—'} <span className="text-xs text-muted-foreground">({row.kind === 'STAFF' ? 'staff' : 'customer'})</span>
                  </span>
                  {canManage ? (
                    <Button variant="ghost" size="sm" aria-label={`Remove +${row.phoneNumber}`} onClick={() => remove.mutate(row.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          ) : (
            <p className="mb-3 text-xs text-muted-foreground">No numbers added.</p>
          )}
          {canManage ? (
            <form
              className="grid gap-2 sm:grid-cols-[110px_1fr] sm:items-center"
              onSubmit={(e) => {
                e.preventDefault();
                add.mutate();
              }}
            >
              <select aria-label="Kind" className={selectClass} value={kind} onChange={(e) => { setKind(e.target.value as 'STAFF' | 'CUSTOMER'); setWho(''); }}>
                <option value="STAFF">Staff</option>
                <option value="CUSTOMER">Customer</option>
              </select>
              <Input aria-label="WhatsApp number" placeholder="+91 98765 43210" value={phone} onChange={(e) => setPhone(e.target.value)} />
              <Input aria-label={kind === 'STAFF' ? 'Search staff' : 'Search customers'} placeholder={kind === 'STAFF' ? 'Search staff…' : 'Search customers…'} value={search} onChange={(e) => setSearch(e.target.value)} />
              <select aria-label={kind === 'STAFF' ? 'Staff member' : 'Customer'} className={selectClass} value={who} onChange={(e) => setWho(e.target.value)}>
                <option value="">Choose…</option>
                {(people.data ?? []).map((o) => (
                  <option key={o.id} value={o.id}>{o.label}</option>
                ))}
              </select>
              <span />
              <Button type="submit" disabled={!phone.trim() || !who || add.isPending}>{add.isPending ? 'Adding…' : 'Add number'}</Button>
            </form>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
