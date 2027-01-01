import { lazy, Suspense, useState, type FormEvent, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge, type BadgeProps } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Leads } from '@/components/ui/icons';
import { Chips, Panel } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useSetup } from '@/features/crm/hooks';
import { useAddTemplate, useRemoveTemplate, useTemplates } from '@/features/crm/inbox/hooks';
import type { Template } from '@/features/crm/types';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const LANGUAGES = [['en', 'English'], ['ta', 'Tamil'], ['hi', 'Hindi'], ['te', 'Telugu'], ['kn', 'Kannada'], ['ml', 'Malayalam'], ['mr', 'Marathi'], ['bn', 'Bengali'], ['gu', 'Gujarati']].map(([value, label]) => ({ value, label }));
const KINDS = [{ value: 'UTILITY', label: 'Service: about their enquiry or order' }, { value: 'MARKETING', label: 'Offer: only to people who agreed' }];
const SAYS: Record<string, [BadgeProps['variant'], string]> = { APPROVED: ['success', 'Approved'], PENDING: ['warning', 'Waiting for Meta'], REJECTED: ['destructive', 'Refused'], PAUSED: ['secondary', 'Paused by Meta'], DISABLED: ['destructive', 'Switched off by Meta'] };

const EmailTemplates = lazy(() => import('@/features/crm/email/EmailTemplates'));
const VIEWS = [{ value: 'whatsapp', label: 'WhatsApp' }, { value: 'email', label: 'Email' }] as const;

export function TemplatesPage() {
  const features = useSetup().data?.document.features;
  const may = hasPermission(useAuthStore((s) => s.user), 'crm_config:write');
  const [params, setParams] = useSearchParams();
  const view = features?.email && params.get('view') === 'email' ? 'email' : 'whatsapp';
  const views = features?.email ? <Chips quiet className="mb-4" label="Show" options={VIEWS} value={view} onChange={(next) => setParams(next === 'email' ? { view: next } : {}, { replace: true })} /> : null;
  if (view === 'email') return <AppLayout><PageHeader title="Email templates" description="Texts that staff choose when they write to somebody" />{views}<Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading…</p>}><EmailTemplates may={may} /></Suspense></AppLayout>;
  if (features?.inbox !== false) return <Messages views={views} />;
  return <AppLayout><PageHeader title="WhatsApp messages" />{views}<SwitchedOff what="The WhatsApp inbox" /></AppLayout>;
}

function Messages({ views }: { views: ReactNode }) {
  const user = useAuthStore((s) => s.user);
  const may = hasPermission(user, 'crm_config:write');
  const templates = useTemplates();
  const remove = useRemoveTemplate();
  const { confirm, confirmDialog } = useConfirm();
  const drop = async (template: Template) => {
    if (!(await confirm({ title: `Remove ${template.title}?`, description: 'Staff cannot send it any more. It is removed at WhatsApp too.', confirmLabel: 'Remove', variant: 'destructive' }))) return;
    remove.mutate(template.id, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not remove it')) });
  };
  return (
    <AppLayout>
      <PageHeader title="WhatsApp messages" description="Written here, approved by Meta, sent when the 24 hours are over" />
      {views}
      <div className="grid items-start gap-4 lg:grid-cols-3">
        <div className="min-w-0 lg:col-span-2">
          <QueryState query={templates} what="messages" rows={4} cols={2} isEmpty={(data) => data.length === 0} empty={<EmptyState icon={Leads} title="No messages yet" description="Write the first one, for example to follow up on an enquiry." />}>
            {(data) => (
              <ul className="space-y-3">
                {data.map((template) => {
                  const [tone, words] = SAYS[template.status] ?? ['secondary', template.status];
                  return (
                    <li key={template.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                      <div className="flex flex-wrap items-center gap-2">
                        <h2 className="font-semibold">{template.title}</h2>
                        <Badge variant={tone}>{words}</Badge>
                        <span className="text-muted-foreground">{LANGUAGES.find((one) => one.value === template.language)?.label ?? template.language}, {template.category === 'MARKETING' ? 'offer' : 'service'}</span>
                        {may ? <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Remove ${template.title}`} onClick={() => void drop(template)}>Remove</Button> : null}
                      </div>
                      <p className="mt-2 whitespace-pre-wrap wrap-anywhere">{template.body.replace(/\{\{(\d+)\}\}/g, (all, n: string) => (template.variables[Number(n) - 1] ? `{{${template.variables[Number(n) - 1]}}}` : all))}</p>
                      {template.rejectedReason ? <p className="mt-1 text-destructive">{template.rejectedReason}</p> : null}
                    </li>
                  );
                })}
              </ul>
            )}
          </QueryState>
        </div>
        {may ? <NewMessage /> : null}
      </div>
      {confirmDialog}
    </AppLayout>
  );
}

function NewMessage() {
  const add = useAddTemplate();
  const [title, setTitle] = useState('');
  const [language, setLanguage] = useState('en');
  const [category, setCategory] = useState('UTILITY');
  const [body, setBody] = useState('');
  const send = (event: FormEvent) => {
    event.preventDefault();
    add.mutate({ title: title.trim(), language, category, body: body.trim() }, {
      onSuccess: () => { setTitle(''); setBody(''); toast.success('Sent to Meta. It usually answers within a day.'); },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not send it to Meta')),
    });
  };
  return (
    <Panel title="New message">
      <form className="space-y-2" onSubmit={send}>
        <Input aria-label="Name" maxLength={60} value={title} placeholder="Name, like Follow up" onChange={(event) => setTitle(event.target.value)} />
        <ChoiceSelect aria-label="Kind" value={category} onValueChange={setCategory} options={KINDS} />
        <ChoiceSelect aria-label="Language" value={language} onValueChange={setLanguage} options={LANGUAGES} />
        <Textarea aria-label="Text" rows={4} maxLength={1024} value={body} placeholder="Hello {{name}}, about your enquiry. Shall we go on?" onChange={(event) => setBody(event.target.value)} />
        <p className="text-xs text-muted-foreground">Write a blank as {'{{name}}'} or {'{{date}}'}. Words must stand before and after it. Meta charges for messages beyond the free ones.</p>
        <Button type="submit" size="sm" loading={add.isPending} disabled={!title.trim() || !body.trim()}>Send to Meta</Button>
      </form>
    </Panel>
  );
}

export default TemplatesPage;
