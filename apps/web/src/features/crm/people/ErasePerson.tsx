import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { FormErrorBanner, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { apiData } from '@/lib/api-data';
import { getApiErrorMessage } from '@/lib/api-error';
import { whenText } from '../when';
import { Panel } from '../components/bits';
import { useCrmKey, useWrite } from '../hooks';
import type { Erased, Erasure } from '../types';
import { count } from '../words';

const KINDS: [keyof Erased, string, string][] = [
  ['leads', 'lead', 'leads'], ['openDeals', 'open deal', 'open deals'], ['chats', 'chat', 'chats'], ['messages', 'message', 'messages'], ['emails', 'email', 'emails'], ['comments', 'comment', 'comments'],
  ['files', 'file', 'files'], ['tasks', 'task', 'tasks'], ['meetings', 'meeting', 'meetings'], ['visits', 'visit', 'visits'], ['forms', 'form entry', 'form entries'], ['campaigns', 'place on a campaign list', 'places on campaign lists'], ['afterSale', 'after-sale record', 'after-sale records'],
];
export const removedText = (removed: Erased) => KINDS.filter(([key]) => removed[key] > 0).map(([key, one, many]) => count(removed[key], one, many)).join(', ');
const ASKED_BY = { PERSON: 'The person', FOR_THEM: 'Somebody for them', AUTHORITY: 'An authority', COMPANY: 'Nobody: we decided it' } as const;

/** Deletes one person for good. It shows first what goes and what has to stay. */
export default function ErasePerson({ id, name, onClose }: { id: string; name: string; onClose: () => void }) {
  const key = useCrmKey();
  const navigate = useNavigate();
  const found = useQuery({ queryKey: key('erase', id), queryFn: async () => apiData<{ removed: Erased; staysCustomer: boolean }>(await api.get(`/crm/people/${id}/erase`)), staleTime: 0 });
  const erase = useWrite(async (askedBy: string) => apiData<{ id: string }>(await api.post(`/crm/people/${id}/erase`, { askedBy, confirmed: true })));
  const [askedBy, setAskedBy] = useState('');
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState('');
  const go = () => {
    const wrong = !askedBy ? 'Say who asked for it' : !sure ? 'Tick that you know it cannot be taken back' : '';
    setProblem(wrong);
    if (wrong) return;
    erase.mutate(askedBy, {
      onSuccess: () => { toast.success('The data of this person was deleted'); navigate('/crm/people', { replace: true }); },
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not delete the data')),
    });
  };
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>Delete the data of {name}?</DialogTitle><DialogDescription>In every shop of your company, for good. It does not go to the Bin.</DialogDescription></DialogHeader>
        <QueryState query={found} what="records" rows={3} cols={1} isEmpty={() => false}>
          {({ removed, staysCustomer }) => (
            <div className="space-y-4 text-sm">
              <div><p className="font-medium">This is removed</p><p className="text-muted-foreground">Name, numbers and emails{removedText(removed) ? `, ${removedText(removed)}` : ''}.</p></div>
              <div>
                <p className="font-medium">This stays</p>
                <ul className="space-y-1 text-muted-foreground">
                  {staysCustomer ? <li>The customer in Inventory, with quotations, orders and invoices. Tax documents have to be kept. A customer without any you can delete in Inventory.</li> : null}
                  {removed.closedDeals > 0 ? <li>{count(removed.closedDeals, 'won or lost deal', 'won or lost deals')} as a number in your reports, without a name.</li> : null}
                  <li>A mark that nobody can read, so that no list, campaign or reminder writes to this person again. If they write to you themselves, you can answer.</li>
                  <li>Backup files made before today still hold the person until you delete them. Technical copies of emails go by themselves within 90 days.</li>
                </ul>
              </div>
              <div className="space-y-1.5"><p className="font-medium">Who asked for it?</p><ChoiceSelect aria-label="Who asked for it?" value={askedBy} onValueChange={setAskedBy} options={Object.entries(ASKED_BY).map(([value, label]) => ({ value, label }))} /></div>
              <label className="flex items-start gap-2.5"><input type="checkbox" className="mt-0.5 h-4 w-4" checked={sure} onChange={(event) => setSure(event.target.checked)} />I know that this cannot be taken back.</label>
            </div>
          )}
        </QueryState>
        <FormErrorBanner message={problem} />
        <DialogFooter><Button type="button" variant="outline" onClick={onClose}>Cancel</Button><Button type="button" variant="destructive" disabled={!found.data} loading={erase.isPending} loadingLabel="Deleting…" onClick={go}>Delete for good</Button></DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The requests that were carried out, for the owner to show if somebody asks. */
export function Erasures() {
  const key = useCrmKey();
  const all = useQuery({ queryKey: key('erasures'), queryFn: async () => apiData<Erasure[]>(await api.get('/crm/erasures')) });
  return (
    <Panel title="Deleted on request">
      <p className="mb-4 -mt-2 text-sm text-muted-foreground">When somebody asks you to delete their data, open the person and choose “Delete this person's data”. Each time is written down here, without the name.</p>
      <QueryState query={all} what="requests" rows={2} cols={2} isEmpty={(data) => data.length === 0} empty={<p className="text-sm text-muted-foreground">Nobody has asked yet.</p>}>
        {(data) => (
          <ul className="divide-y divide-border text-sm">
            {data.map((one) => <li key={one.id} className="py-2 first:pt-0 last:pb-0"><p className="font-medium">{whenText(one.at)}{one.by ? `, by ${one.by}` : ''}</p><p className="text-muted-foreground">Asked by: {ASKED_BY[one.askedBy].toLowerCase()}. Removed: {removedText(one.removed) || 'name and numbers'}.</p></li>)}
          </ul>
        )}
      </QueryState>
    </Panel>
  );
}
