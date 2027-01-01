import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { useDeleteDeal, useDeleteLead } from '../hooks';

const WAITS = 'It waits in the Bin for 30 days and can be restored from there.';

/** Deletes one lead, and asks once more when open deals go with it. */
export function DeleteLead({ id, name, onDeleted }: { id: string; name: string; onDeleted: () => void }) {
  const remove = useDeleteLead();
  const { confirm, confirmDialog } = useConfirm();
  const go = async (withDeals = false) => {
    try {
      await remove.mutateAsync({ id, withDeals });
      toast.success(`${name} is in the Bin`);
      onDeleted();
    } catch (error) {
      const message = getApiErrorMessage(error, 'Could not delete the lead');
      if (getApiErrorCode(error) !== 'HAS_DEALS') return void toast.error(message);
      if (await confirm({ title: 'Delete the open deals too?', description: `${message}. They go to the Bin with it, and come back with it.`, confirmLabel: 'Delete all', variant: 'destructive' })) await go(true);
    }
  };
  const ask = async () => {
    if (await confirm({ title: `Delete the lead of ${name}?`, description: `${WAITS} The person and the chat stay.`, confirmLabel: 'Delete', variant: 'destructive' })) await go();
  };
  return <><Button type="button" size="sm" variant="ghost" loading={remove.isPending} onClick={() => void ask()}><Trash2 aria-hidden="true" /> Delete</Button>{confirmDialog}</>;
}

export function DeleteDeal({ id, title, onDeleted }: { id: string; title: string; onDeleted: () => void }) {
  const remove = useDeleteDeal();
  const { confirm, confirmDialog } = useConfirm();
  const ask = async () => {
    if (!(await confirm({ title: `Delete the deal ${title}?`, description: WAITS, confirmLabel: 'Delete', variant: 'destructive' }))) return;
    remove.mutate(id, { onSuccess: () => { toast.success(`${title} is in the Bin`); onDeleted(); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not delete the deal')) });
  };
  return <><Button type="button" variant="outline" loading={remove.isPending} onClick={() => void ask()}><Trash2 aria-hidden="true" /> Delete</Button>{confirmDialog}</>;
}
