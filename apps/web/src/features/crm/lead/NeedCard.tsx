import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Check, Clock } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatMoney } from '@/lib/format-money';
import { Facts, Panel } from '../components/bits';
import { OwnFields, answersFrom, typedFrom } from '../components/OwnFields';
import { useUpdateLead } from '../hooks';
import { recordCommentsApi } from '@/api/record-comments';
import type { LeadChanges, LeadDetail, Setup } from '../types';
import { plainDayText } from '../when';
import { answerText, ownFields, sourceName } from '../words';
import { OwnerField } from './OwnerField';

/** Saves a file of the lead, under its own name. */
async function openFile(leadId: string, commentId: string, fileId: string, name: string) {
  try {
    const link = document.createElement('a');
    link.href = URL.createObjectURL(await recordCommentsApi.download('crm/leads', leadId, commentId, fileId));
    link.download = name;
    link.click();
    URL.revokeObjectURL(link.href);
  } catch (error) {
    toast.error(getApiErrorMessage(error, 'Could not get the file'));
  }
}

export function NeedCard({ lead, setup, mayWrite }: { lead: LeadDetail; setup: Setup | undefined; mayWrite: boolean }) {
  const [editing, setEditing] = useState(false);
  const own = ownFields(setup?.document).map((field) => {
    const text = answerText(lead.answers[field.key]);
    if (!text) return { label: field.label, value: text };
    if (field.type === 'person' || field.type === 'product') return { label: field.label, value: lead.refs?.[field.key]?.name ?? 'No longer there' };
    if (field.type === 'file') {
      const file = lead.refs?.[field.key];
      return { label: field.label, value: file?.commentId ? <button type="button" className="underline" onClick={() => void openFile(lead.id, file.commentId!, text, file.name)}>{file.name}</button> : 'No longer there' };
    }
    if (field.type === 'date') return { label: field.label, value: plainDayText(text) };
    if (field.type === 'money') return { label: field.label, value: formatMoney(Number(text)) };
    // Only an http address becomes a link: an old answer may be anything.
    if (field.type === 'link' && /^https?:\/\//i.test(text)) return { label: field.label, value: <a href={text} target="_blank" rel="noopener noreferrer" className="underline">{text}</a> };
    return { label: field.label, value: text };
  });
  return (
    <Panel title="What they need" action={mayWrite && !editing ? <Button type="button" size="sm" variant="ghost" aria-label="Edit what they need" onClick={() => setEditing(true)}>Edit</Button> : null}>
      {editing ? <NeedForm lead={lead} setup={setup} onClose={() => setEditing(false)} /> : (
        <Facts rows={[
          { label: 'Needs', value: lead.need, missing: 'Not known' },
          { label: 'Product group', value: lead.productGroup },
          { label: 'Quantity', value: lead.quantity, missing: 'Not known' },
          ...(setup?.hiddenFields?.includes('budget') ? [] : [{ label: 'Budget', value: lead.budget === null ? null : formatMoney(Number(lead.budget)), missing: 'Not known' }]),
          { label: 'Needed by', value: lead.neededBy && plainDayText(lead.neededBy), missing: 'Not known' },
          ...own,
          { label: 'Source', value: sourceName(setup, lead.sourceKey) },
          { label: 'Owner', value: <OwnerField lead={lead} /> },
        ]} />
      )}
    </Panel>
  );
}

function NeedForm({ lead, setup, onClose }: { lead: LeadDetail; setup: Setup | undefined; onClose: () => void }) {
  const id = useId();
  const update = useUpdateLead(lead.id);
  const before = { need: lead.need, productGroup: lead.productGroup ?? '', quantity: lead.quantity ?? '', budget: lead.budget ?? '', neededBy: lead.neededBy ?? '' };
  const answered = typedFrom(setup?.document, lead.answers);
  const [typed, setTyped] = useState(before);
  const [answers, setAnswers] = useState(answered);
  const [problem, setProblem] = useState('');
  const field = (name: keyof typeof before) => ({ id: `${id}-${name}`, value: typed[name], onChange: (e: { target: { value: string } }) => setTyped((now) => ({ ...now, [name]: e.target.value })) });

  const save = (event: FormEvent) => {
    event.preventDefault();
    const budget = typed.budget.replace(/[₹,\s]/g, '');
    if (budget && !/^\d{1,13}(\.\d{1,2})?$/.test(budget)) {
      setProblem('Type the budget as a number');
      return;
    }
    // Only what was changed, so an answer a colleague gave in the meantime is not written over.
    const changes: LeadChanges = {};
    for (const name of ['need', 'productGroup', 'quantity', 'neededBy'] as const) if (typed[name].trim() !== before[name].trim()) changes[name] = name === 'need' ? typed.need.trim() : typed[name].trim() || null;
    if (budget !== before.budget) changes.budget = budget ? Number(budget) : null;
    const own = answersFrom(setup?.document, answers, answered);
    if (Object.keys(own).length > 0) changes.answers = own;
    if (Object.keys(changes).length === 0) {
      onClose();
      return;
    }
    update.mutate(changes, { onSuccess: () => { toast.success('Saved'); onClose(); }, onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save')) });
  };

  return (
    <form onSubmit={save} className="space-y-3" noValidate>
      <div className="space-y-1.5"><Label htmlFor={`${id}-need`}>Needs</Label><Textarea {...field('need')} maxLength={2000} /></div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5"><Label htmlFor={`${id}-productGroup`}>Product group</Label><Input {...field('productGroup')} maxLength={100} /></div>
        <div className="space-y-1.5"><Label htmlFor={`${id}-quantity`}>Quantity</Label><Input {...field('quantity')} maxLength={60} /></div>
        {setup?.hiddenFields?.includes('budget') ? null : <div className="space-y-1.5"><Label htmlFor={`${id}-budget`}>Budget</Label><Input {...field('budget')} inputMode="numeric" placeholder="₹" /></div>}
        <div className="space-y-1.5"><Label htmlFor={`${id}-neededBy`}>Needed by</Label><Input {...field('neededBy')} type="date" /></div>
        <OwnFields document={setup?.document} value={answers} onChange={setAnswers} shopId={lead.shop?.id ?? null} leadId={lead.id} refs={lead.refs} />
      </div>
      <FormErrorBanner message={problem} />
      <div className="flex justify-end gap-2">
        <Button type="button" variant="outline" size="sm" onClick={onClose}>Cancel</Button>
        <Button type="submit" size="sm" loading={update.isPending}>Save</Button>
      </div>
    </form>
  );
}

/** The answers a lead needs before it counts as qualified. */
export function QualifyCard({ lead }: { lead: LeadDetail }) {
  if (lead.questions.length === 0) return null;
  return (
    <Panel title="Ready to be qualified?">
      <ul className="space-y-2 text-sm">
        {lead.questions.map((one) => (
          <li key={one.key} className="flex items-center gap-2.5">
            {one.answered ? <Check className="h-4 w-4 text-emerald-600" aria-hidden="true" /> : <Clock className="h-4 w-4 text-muted-foreground" aria-hidden="true" />}
            <span className={one.answered ? undefined : 'text-muted-foreground'}>{one.label}</span>
            <span className="ml-auto text-xs text-muted-foreground">{one.answered ? <span className="sr-only">answered</span> : one.needed ? 'ask' : 'good to know'}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-xs text-muted-foreground">The lead becomes qualified by itself when the person was spoken to and every needed answer is there.</p>
    </Panel>
  );
}
