import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Tags, X } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { getApiErrorMessage } from '@/lib/api-error';
import { useLabelLead } from '../hooks';
import type { LeadDetail } from '../types';

/** The labels of a lead: put on and taken off by hand, or by an automation. */
export function Labels({ lead, mayWrite }: { lead: LeadDetail; mayWrite: boolean }) {
  const change = useLabelLead(lead.id);
  const [adding, setAdding] = useState(false);
  const [text, setText] = useState('');
  const failed = (error: unknown) => toast.error(getApiErrorMessage(error, 'Could not change the labels'));
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!text.trim()) return setAdding(false);
    change.mutate({ label: text.trim() }, { onSuccess: () => { setText(''); setAdding(false); }, onError: failed });
  };
  return (
    <span className="flex flex-wrap items-center gap-1.5">
      {lead.labels?.map((label) => (
        <Badge key={label} variant="secondary" className="gap-1">
          {label}
          {mayWrite ? <button type="button" aria-label={`Take off the label ${label}`} disabled={change.isPending} onClick={() => change.mutate({ label, off: true }, { onError: failed })}><X size={12} aria-hidden="true" /></button> : null}
        </Badge>
      ))}
      {!mayWrite ? null : adding ? (
        <form onSubmit={add} className="flex items-center gap-1.5">
          <Input autoFocus aria-label="New label" className="h-8 w-36" value={text} maxLength={40} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Escape') setAdding(false); }} />
          <Button type="submit" size="sm" variant="outline" loading={change.isPending}>Add</Button>
        </form>
      ) : <Button type="button" size="sm" variant="ghost" onClick={() => setAdding(true)}><Tags aria-hidden="true" /> Add label</Button>}
    </span>
  );
}
