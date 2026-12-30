import { useId, useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { FollowUpField } from '../components/FollowUpField';
import { usePlanFollowUp, useWriteNote } from '../hooks';
import type { LeadDetail } from '../types';
import { dayFromToday, followUpProblem, plannedFor, toMoment } from '../when';
import { isOpen } from '../words';
import { CallForm } from './CallForm';

export type WorkTab = 'call' | 'note' | 'follow-up';

/** What was done, and what comes next. */
export function WorkCard({ lead, tab, onTab }: { lead: LeadDetail; tab: WorkTab; onTab: (tab: WorkTab) => void }) {
  return (
    <Card id="crm-work" className="min-w-0 p-4">
      <Tabs value={tab} onValueChange={(next) => onTab(next as WorkTab)}>
        <TabsList aria-label="Work on this lead">
          <TabsTrigger value="call">Record a call</TabsTrigger>
          <TabsTrigger value="note">Write a note</TabsTrigger>
          {lead.statusKind !== 'CLOSED' ? <TabsTrigger value="follow-up">Plan a follow-up</TabsTrigger> : null}
        </TabsList>
        <TabsContent value="call" className="mt-4"><CallForm lead={lead} /></TabsContent>
        <TabsContent value="note" className="mt-4"><NoteForm leadId={lead.id} /></TabsContent>
        <TabsContent value="follow-up" className="mt-4"><PlanForm leadId={lead.id} /></TabsContent>
      </Tabs>
      {isOpen(lead.statusKind) ? null : <p className="mt-3 text-xs text-muted-foreground">This lead is {lead.statusKind === 'CLOSED' ? 'closed' : 'a customer'}. What you save here stays in its history.</p>}
    </Card>
  );
}

function NoteForm({ leadId }: { leadId: string }) {
  const id = useId();
  const write = useWriteNote(leadId);
  const [note, setNote] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!note.trim()) return;
    write.mutate(note.trim(), { onSuccess: () => { toast.success('Note saved'); setNote(''); } });
  };
  return (
    <form onSubmit={save} className="space-y-3">
      <div className="space-y-1.5">
        <Label htmlFor={id}>Note</Label>
        <Textarea id={id} value={note} maxLength={4000} onChange={(e) => setNote(e.target.value)} />
      </div>
      {write.isError ? <FormErrorBanner message={getApiErrorMessage(write.error, 'Could not save the note')} /> : null}
      <div className="flex justify-end"><Button type="submit" className="w-full sm:w-auto" disabled={!note.trim()} loading={write.isPending}>Save note</Button></div>
    </form>
  );
}

function PlanForm({ leadId }: { leadId: string }) {
  const id = useId();
  const plan = usePlanFollowUp(leadId);
  const [when, setWhen] = useState(() => plannedFor(dayFromToday(1)));
  const [note, setNote] = useState('');
  const [problem, setProblem] = useState('');
  const save = (event: FormEvent) => {
    event.preventDefault();
    const dueAt = toMoment(when);
    const wrong = dueAt ? followUpProblem(when) : 'Choose a date and a time';
    setProblem(wrong ?? '');
    if (wrong || !dueAt) return;
    plan.mutate({ dueAt, note: note.trim() || undefined }, {
      onSuccess: () => { toast.success('Follow-up planned'); setNote(''); setWhen(plannedFor(dayFromToday(1))); },
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not plan the follow-up')),
    });
  };
  return (
    <form onSubmit={save} className="space-y-4">
      <FollowUpField label="When?" optional={false} value={when} onChange={setWhen} />
      <div className="space-y-1.5">
        <Label htmlFor={id}>What for?</Label>
        <Input id={id} value={note} maxLength={500} placeholder="Example: send the price for 20 chairs first" onChange={(e) => setNote(e.target.value)} />
      </div>
      <FormErrorBanner message={problem} />
      <div className="flex justify-end"><Button type="submit" className="w-full sm:w-auto" loading={plan.isPending}>Save follow-up</Button></div>
    </form>
  );
}
