import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips } from '../components/bits';
import type { Article } from '../types';
import { useArticles, useRemoveArticle, useSaveArticle } from './hooks';

/** Help articles: looked up while answering. With `onUse` one press puts the text into the answer. */
export function ArticlesDialog({ onClose, onUse }: { onClose: () => void; onUse?: (text: string) => void }) {
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-h-[85vh] overflow-y-auto"><Articles onUse={onUse && ((text) => { onUse(text); onClose(); })} /></DialogContent>
    </Dialog>
  );
}

function Articles({ onUse }: { onUse?: (text: string) => void }) {
  const access = useCrmAccess();
  const manages = access.manage || access.company;
  const [q, setQ] = useState('');
  const [label, setLabel] = useState('');
  const [editing, setEditing] = useState<Article | 'new' | null>(null);
  const articles = useArticles(q, label);
  const labels = articles.data?.labels ?? [];
  if (editing) return <Editor article={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />;
  return (
    <>
      <DialogHeader><DialogTitle>Help articles</DialogTitle><DialogDescription>Only staff see them. A customer reads what you put into your answer.</DialogDescription></DialogHeader>
      <Input aria-label="Search the articles" type="search" maxLength={100} value={q} placeholder="Words from the title or the text" onChange={(event) => setQ(event.target.value)} />
      {labels.length > 0 ? <Chips quiet label="Label" options={[{ value: '', label: 'All' }, ...labels.map((one) => ({ value: one, label: one }))]} value={label} onChange={setLabel} /> : null}
      <QueryState query={articles} what="articles" rows={3} cols={1} isEmpty={() => false}>
        {(data) => data.items.length === 0 ? <p className="text-sm text-muted-foreground">{q || label ? 'Nothing found.' : 'None yet.'}</p> : (
          <ul className="divide-y divide-border">
            {data.items.map((one) => (
              <li key={one.id} className="space-y-1 py-2 text-sm">
                <details>
                  <summary className="cursor-pointer font-medium">{one.title}</summary>
                  <p className="mt-1 whitespace-pre-wrap text-muted-foreground wrap-anywhere">{one.body}</p>
                </details>
                <div className="flex flex-wrap items-center gap-2">
                  {one.labels.map((each) => <Badge key={each} variant="secondary">{each}</Badge>)}
                  {onUse ? <Button type="button" size="sm" variant="outline" className="ml-auto" aria-label={`Use ${one.title}`} onClick={() => onUse(one.body)}>Put into the answer</Button> : null}
                  {manages ? <Button type="button" size="sm" variant="ghost" aria-label={`Change ${one.title}`} onClick={() => setEditing(one)}>Change</Button> : null}
                </div>
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {manages ? <Button type="button" size="sm" onClick={() => setEditing('new')}>New article</Button> : null}
    </>
  );
}

function Editor({ article, onDone }: { article: Article | null; onDone: () => void }) {
  const save = useSaveArticle();
  const remove = useRemoveArticle();
  const { confirm, confirmDialog } = useConfirm();
  const [title, setTitle] = useState(article?.title ?? '');
  const [body, setBody] = useState(article?.body ?? '');
  const [labels, setLabels] = useState(article?.labels.join(', ') ?? '');
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!title.trim() || !body.trim()) return;
    save.mutate({ id: article?.id, title: title.trim(), body: body.trim(), labels: labels.split(',').map((one) => one.trim()).filter(Boolean) }, { onSuccess: onDone, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save the article')) });
  };
  const ask = async () => {
    if (!article || !(await confirm({ title: `Delete ${article.title}?`, description: 'Nobody can look it up after that.', confirmLabel: 'Delete', variant: 'destructive' }))) return;
    remove.mutate(article.id, { onSuccess: onDone, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not delete the article')) });
  };
  return (
    <form className="space-y-3" onSubmit={submit}>
      <DialogHeader><DialogTitle>{article ? 'Change the article' : 'New article'}</DialogTitle><DialogDescription>Write it as you would answer a customer, then it can be used as it is.</DialogDescription></DialogHeader>
      <Input aria-label="Title" maxLength={120} value={title} placeholder="Title, like Chair warranty" onChange={(event) => setTitle(event.target.value)} />
      <Textarea aria-label="Text" maxLength={4000} rows={8} value={body} onChange={(event) => setBody(event.target.value)} />
      <Input aria-label="Labels" value={labels} placeholder="Labels, with a comma between them" onChange={(event) => setLabels(event.target.value)} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" loading={save.isPending} disabled={!title.trim() || !body.trim()}>Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Back</Button>
        {article ? <Button type="button" size="sm" variant="ghost" className="ml-auto" loading={remove.isPending} onClick={() => void ask()}>Delete</Button> : null}
      </div>
      {confirmDialog}
    </form>
  );
}
