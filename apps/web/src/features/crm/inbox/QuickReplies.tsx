import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { useAddQuickReply, useQuickReplies, useRemoveQuickReply } from './hooks';

/** Answers that are used often: one press puts them into the message. */
export function QuickRepliesDialog({ onClose }: { onClose: () => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto"><Replies /></DialogContent>
    </Dialog>
  );
}

function Replies() {
  const replies = useQuickReplies(true);
  const add = useAddQuickReply();
  const remove = useRemoveQuickReply();
  const [title, setTitle] = useState('');
  const [body, setBody] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !body.trim()) return;
    add.mutate({ title: title.trim(), body: body.trim() }, { onSuccess: () => { setTitle(''); setBody(''); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save it')) });
  };
  return (
    <>
      <DialogHeader><DialogTitle>Quick replies</DialogTitle><DialogDescription>Press one above the message box to use it. You can change the words before you send.</DialogDescription></DialogHeader>
      <QueryState query={replies} what="quick replies" rows={3} cols={1} isEmpty={() => false}>
        {(data) => data.length === 0 ? <p className="text-sm text-muted-foreground">None yet.</p> : (
          <ul className="divide-y divide-border">
            {data.map((reply) => (
              <li key={reply.id} className="flex items-start gap-3 py-2 text-sm">
                <span className="min-w-0 flex-1"><span className="block font-medium">{reply.title}</span><span className="text-muted-foreground wrap-anywhere">{reply.body}</span></span>
                <Button type="button" size="sm" variant="ghost" aria-label={`Remove ${reply.title}`} onClick={() => remove.mutate(reply.id, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not remove it')) })}>Remove</Button>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      <form className="space-y-2" onSubmit={save}>
        <Input aria-label="Name of the reply" maxLength={60} value={title} placeholder="Name, like Shop timing" onChange={(event) => setTitle(event.target.value)} />
        <Textarea aria-label="Words of the reply" maxLength={1000} rows={3} value={body} placeholder="We are open from 10 to 8, every day." onChange={(event) => setBody(event.target.value)} />
        <Button type="submit" size="sm" loading={add.isPending} disabled={!title.trim() || !body.trim()}>Add</Button>
      </form>
    </>
  );
}
