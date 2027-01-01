import { useId, useState, type FormEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { FormErrorBanner, QueryErrorLine } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useMeConfig } from '@/hooks/use-me-config';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { useCrmAccess } from '../access';
import { Panel } from '../components/bits';
import { useCrmKey, useSetup, useWrite } from '../hooks';
import type { Named } from '../types';
import { plainDayText } from '../when';

export type PointsEntry = { id: string; kind: 'SALE' | 'REFERRAL' | 'USED' | 'CORRECTION'; points: number; onDay: string; expiresOn: string | null; about: string; note: string | null; by: string | null };
export type Points = { customer: Named; balance: number; ends: { points: number; on: string } | null; mayCorrect: boolean; total: number; entries: PointsEntry[] };
const KIND: Record<PointsEntry['kind'], string> = { SALE: 'Invoice', REFERRAL: 'Sent somebody who bought', USED: 'Used', CORRECTION: 'Corrected' };
const AT_FIRST = 5;
const isRefused = (error: unknown) => [403, 404].includes((error as { response?: { status?: number } } | null)?.response?.status ?? 0);

/** What a customer has collected. Using points is only written down here: it takes nothing off an invoice. */
export default function PointsCard({ customerId }: { customerId: string }) {
  const access = useCrmAccess();
  const key = useCrmKey();
  const points = useQuery({ queryKey: key('points', customerId), queryFn: async () => apiData<Points>(await api.get(`/crm/loyalty/customers/${customerId}`)), retry: (times, error) => !isRefused(error) && times < 1 });
  const [all, setAll] = useState(false);
  const [open, setOpen] = useState<'use' | 'correct' | null>(null);
  // Somebody who may not see customers has no card here.
  if (points.isError && isRefused(points.error)) return null;
  const data = points.data;
  return (
    <Panel title="Points" action={data && access.write ? (
      <div className="flex gap-2">
        {data.mayCorrect ? <Button type="button" size="sm" variant="ghost" onClick={() => setOpen('correct')}>Correct</Button> : null}
        {data.balance > 0 ? <Button type="button" size="sm" variant="outline" onClick={() => setOpen('use')}>Points were used</Button> : null}
      </div>
    ) : undefined}>
      {points.isError ? <QueryErrorLine error={points.error} what="points" /> : !data ? <p className="text-sm text-muted-foreground">Loading…</p> : (
        <div className="space-y-3 text-sm">
          <p><span className="text-base font-semibold tabular-nums">{data.balance}</span> {data.balance === 1 ? 'point' : 'points'}{data.ends ? <span className="text-muted-foreground">, of which {data.ends.points} end on {plainDayText(data.ends.on)}</span> : null}</p>
          {data.balance < 0 ? <p className="text-muted-foreground">A sale came back after its points were used. The next points pay for that.</p> : null}
          {data.entries.length > 0 ? (
            <ul className="divide-y divide-border">
              {data.entries.slice(0, all ? undefined : AT_FIRST).map((one) => (
                <li key={one.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">
                  <span className="font-medium">{[KIND[one.kind], one.about].filter(Boolean).join(' ')}</span>
                  <span className="text-muted-foreground">{[plainDayText(one.onDay), one.note, one.by].filter(Boolean).join(', ')}</span>
                  <span className="ml-auto tabular-nums">{one.points > 0 ? '+' : ''}{one.points}</span>
                </li>
              ))}
            </ul>
          ) : <p className="text-muted-foreground">Nothing yet.</p>}
          {data.entries.length > AT_FIRST ? <Button type="button" size="sm" variant="ghost" onClick={() => setAll(!all)}>{all ? 'Show fewer' : 'Show more'}</Button> : null}
        </div>
      )}
      {open && data ? <PointsDialog of={data} what={open} onClose={() => setOpen(null)} /> : null}
    </Panel>
  );
}

function PointsDialog({ of, what, onClose }: { of: Points; what: 'use' | 'correct'; onClose: () => void }) {
  const id = useId();
  const use = what === 'use';
  // One key for this window: pressing twice, or again after no answer, takes them once.
  const [key] = useState(() => crypto.randomUUID());
  const write = useWrite(async (body: { points: number; note: string }) => apiData<Points>(await api.post(`/crm/loyalty/customers/${of.customer.id}/${use ? 'used' : 'correct'}`, { ...body, key })));
  const [points, setPoints] = useState('');
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    const number = Number(points);
    const wrong = !Number.isInteger(number) || number === 0 || (use && number < 0) ? 'Type a whole number of points' : number < 0 && -number > of.balance ? `There are ${Math.max(0, of.balance)} points` : use && number > of.balance ? `There are ${of.balance} points` : !use && !note.trim() ? 'Say why' : '';
    setProblem(wrong);
    if (!wrong) write.mutate({ points: number, note: note.trim() }, { onSuccess: () => { toast.success('Written down'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save')) });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <form className="space-y-4" noValidate onSubmit={save}>
          <DialogHeader>
            <DialogTitle>{use ? 'Points were used' : 'Correct the points'}</DialogTitle>
            <DialogDescription>{use ? 'This is only written down. It changes no invoice and no price: give the discount or the gift yourself.' : 'Add points, or take them off with a minus. It stays in the list with your name.'}</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5"><Label htmlFor={`${id}-points`}>How many?</Label><Input id={`${id}-points`} type="number" inputMode="numeric" autoFocus value={points} onChange={(event) => setPoints(event.target.value)} /></div>
          <div className="space-y-1.5"><Label htmlFor={`${id}-note`}>{use ? 'What for? (optional)' : 'Why?'}</Label><Input id={`${id}-note`} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} /></div>
          <FormErrorBanner message={problem} />
          <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Close</Button><Button type="submit" loading={write.isPending}>Save</Button></DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The same on the customer in Inventory: only where the CRM is on, for people who work in it, and while points are on. */
export function CustomerPoints({ customerId }: { customerId: string }) {
  const user = useAuthStore((state) => state.user);
  const on = useMeConfig()?.modules.crm?.usable === true && hasPermission(user, 'crm_lead:read');
  return on ? <WhenOn customerId={customerId} /> : null;
}
function WhenOn({ customerId }: { customerId: string }) {
  return useSetup().data?.document.features.loyalty ? <div className="mt-6"><PointsCard customerId={customerId} /></div> : null;
}
