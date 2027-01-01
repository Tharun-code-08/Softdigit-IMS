import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { EmptyState, FormErrorBanner, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Leads } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { Panel } from '../components/bits';
import type { EmailTemplate } from '../types';
import { useEmailTemplates, useRemoveEmailTemplate, useSaveEmailTemplate } from './hooks';

const NEW = { name: '', subject: '', body: '' };

/** The shop's own email texts. Only who may change the CRM setup writes them; everybody uses them. */
export default function EmailTemplates({ may }: { may: boolean }) {
  const templates = useEmailTemplates();
  const remove = useRemoveEmailTemplate();
  const { confirm, confirmDialog } = useConfirm();
  const [changing, setChanging] = useState<EmailTemplate | null>(null);
  const drop = async (template: EmailTemplate) => {
    if (!(await confirm({ title: `Remove ${template.name}?`, description: 'Staff cannot choose it any more. Emails that were sent stay.', confirmLabel: 'Remove', variant: 'destructive' }))) return;
    remove.mutate(template.id, { onSuccess: () => setChanging(null), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not remove it')) });
  };
  return (
    <div className="grid items-start gap-4 lg:grid-cols-3">
      <div className="min-w-0 lg:col-span-2">
        <QueryState query={templates} what="templates" rows={4} cols={2} isEmpty={(data) => data.length === 0} empty={<EmptyState icon={Leads} title="No templates yet" description="Write a text that staff send often, for example with a price list." />}>
          {(data) => (
            <ul className="space-y-3">
              {data.map((one) => (
                <li key={one.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-semibold">{one.name}</h2>
                    {may ? <span className="ml-auto flex gap-2"><Button type="button" size="sm" variant="ghost" aria-label={`Change ${one.name}`} onClick={() => setChanging(one)}>Change</Button><Button type="button" size="sm" variant="ghost" aria-label={`Remove ${one.name}`} onClick={() => void drop(one)}>Remove</Button></span> : null}
                  </div>
                  <p className="mt-2 font-medium wrap-anywhere">{one.subject}</p>
                  <p className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">{one.body}</p>
                </li>
              ))}
            </ul>
          )}
        </QueryState>
      </div>
      {may ? <Write key={changing?.id ?? 'new'} was={changing} onDone={() => setChanging(null)} /> : null}
      {confirmDialog}
    </div>
  );
}

function Write({ was, onDone }: { was: EmailTemplate | null; onDone: () => void }) {
  const save = useSaveEmailTemplate();
  const [typed, setTyped] = useState(was ? { name: was.name, subject: was.subject, body: was.body } : NEW);
  const [problem, setProblem] = useState('');
  const set = (change: Partial<typeof NEW>) => setTyped((now) => ({ ...now, ...change }));
  const send = (event: FormEvent) => {
    event.preventDefault();
    setProblem('');
    save.mutate({ ...(was ? { id: was.id } : {}), name: typed.name.trim(), subject: typed.subject.trim(), body: typed.body.trim() }, {
      onSuccess: () => { toast.success('Template saved'); setTyped(NEW); onDone(); },
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save the template')),
    });
  };
  return (
    <Panel title={was ? 'Change the template' : 'New template'}>
      <form className="space-y-2" onSubmit={send}>
        <Input aria-label="Name" maxLength={60} value={typed.name} placeholder="Name, like Price list" onChange={(event) => set({ name: event.target.value })} />
        <Input aria-label="Subject" maxLength={200} value={typed.subject} placeholder="Subject" onChange={(event) => set({ subject: event.target.value })} />
        <Textarea aria-label="Text" rows={10} maxLength={10_000} value={typed.body} placeholder={'Dear {{name}},\n\nthank you for asking about {{need}}.\n\n{{staff}}, {{shop}}'} onChange={(event) => set({ body: event.target.value })} />
        <p className="text-xs text-muted-foreground">Blanks: {'{{name}}, {{company}}, {{need}}, {{staff}}, {{shop}}'}. They are filled in, and staff can change the text before it goes.</p>
        <FormErrorBanner message={problem} />
        <div className="flex gap-2">
          <Button type="submit" size="sm" loading={save.isPending} disabled={!typed.name.trim() || !typed.subject.trim() || !typed.body.trim()}>Save</Button>
          {was ? <Button type="button" size="sm" variant="outline" onClick={onDone}>Cancel</Button> : null}
        </div>
      </form>
    </Panel>
  );
}
