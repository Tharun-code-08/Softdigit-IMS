import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Dialog } from '@/components/ui/Dialog';
import { buttonClass } from '@/components/ui/button';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { supportApi, SUPPORT_MESSAGE_MAX, type CannedReply } from '@/lib/support-api';

const newId = () => (typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()));

/** Edit the canned replies both admins pick from in a conversation. Saved as one list; the save is audited. */
export function CannedRepliesDialog({ onClose }: { onClose: () => void }) {
  const toast = useToast();
  const client = useQueryClient();
  const query = useQuery({ queryKey: ['support', 'canned'], queryFn: supportApi.cannedReplies });
  const [items, setItems] = useState<CannedReply[] | null>(null);
  useEffect(() => {
    if (query.data && items === null) setItems(query.data);
  }, [query.data, items]);
  const save = useMutation({
    mutationFn: (replies: CannedReply[]) => supportApi.setCannedReplies(replies),
    onSuccess: async () => {
      await client.invalidateQueries({ queryKey: ['support', 'canned'] });
      toast.show('Canned replies saved', 'success');
      onClose();
    },
  });
  const list = items ?? [];
  const valid = list.every((r) => r.title.trim() && r.body.trim());
  const change = (id: string, patch: Partial<CannedReply>) => setItems(list.map((r) => (r.id === id ? { ...r, ...patch } : r)));

  return (
    <Dialog title="Canned replies" description="Ready-made answers to insert into a reply. Review before sending; nothing is sent automatically." onClose={onClose} busy={save.isPending} size="lg">
      {query.isPending && <p className="text-sm text-slate-600">Loading…</p>}
      <div className="max-h-[55vh] space-y-4 overflow-y-auto pr-1">
        {list.map((reply, index) => (
          <fieldset key={reply.id} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <legend className="sr-only">Reply {index + 1}</legend>
            <label className="block text-sm">
              <span className="text-xs font-medium text-slate-600">Title</span>
              <input value={reply.title} maxLength={80} onChange={(e) => change(reply.id, { title: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5" />
            </label>
            <label className="block text-sm">
              <span className="text-xs font-medium text-slate-600">Text</span>
              <textarea value={reply.body} maxLength={SUPPORT_MESSAGE_MAX} rows={3} onChange={(e) => change(reply.id, { body: e.target.value })} className="mt-1 w-full rounded-md border border-slate-300 px-2 py-1.5" />
            </label>
            <button type="button" className={buttonClass('ghost', 'sm')} onClick={() => setItems(list.filter((r) => r.id !== reply.id))}>
              Remove
            </button>
          </fieldset>
        ))}
        {items !== null && list.length === 0 && <p className="text-sm text-slate-500">No canned replies yet.</p>}
      </div>
      {save.isError && (
        <p role="alert" className="mt-3 text-sm text-red-700">
          {errorMessage(save.error)}
        </p>
      )}
      <div className="mt-4 flex flex-wrap justify-between gap-2">
        <button type="button" className={buttonClass('secondary', 'sm')} disabled={list.length >= 50} onClick={() => setItems([...list, { id: newId(), title: '', body: '' }])}>
          Add reply
        </button>
        <div className="flex gap-2">
          <button type="button" className={buttonClass('secondary', 'sm')} onClick={onClose} disabled={save.isPending}>
            Cancel
          </button>
          <button type="button" className={buttonClass('primary', 'sm')} disabled={!valid || save.isPending || items === null} onClick={() => save.mutate(list.map((r) => ({ ...r, title: r.title.trim(), body: r.body.trim() })))}>
            {save.isPending ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </Dialog>
  );
}
