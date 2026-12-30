import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { ArrowRight, Calendar, Check, FileText, Leads, Pencil, Phone, SquarePen, Users, type LucideIcon } from '@/components/ui/icons';
import { cn } from '@/lib/cn';
import { Panel, StatusPill } from '../components/bits';
import { historyOf, type HistoryItem } from '../history';
import type { LeadDetail, Setup } from '../types';
import { whenText } from '../when';

const ICON: Record<HistoryItem['icon'], LucideIcon> = { call: Phone, note: SquarePen, 'follow-up': Calendar, person: Users, added: Leads, status: ArrowRight, customer: Check, quotation: FileText, change: Pencil };
const FIRST = 6;

export function History({ lead, setup }: { lead: LeadDetail; setup: Setup | undefined }) {
  const [all, setAll] = useState(false);
  const items = historyOf(lead.timeline, setup);
  return (
    <Panel title="History" action={items.length > FIRST ? <Button type="button" variant="ghost" size="sm" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show less' : 'Show all'}</Button> : null}>
      <ol className="space-y-4">
        {(all ? items : items.slice(0, FIRST)).map((item) => {
          const Icon = ICON[item.icon];
          return (
            <li key={item.id} className="flex gap-3 text-sm">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground"><Icon className="h-4 w-4" aria-hidden="true" /></span>
              <div className="min-w-0 flex-1 sm:flex sm:justify-between sm:gap-4">
                <div className="min-w-0">
                  <p className="font-medium">{item.title}</p>
                  {item.text ? <p className="whitespace-pre-line text-muted-foreground wrap-anywhere">{item.text}</p> : null}
                  {item.statusKey ? <div className={cn('mt-1', item.undone && 'line-through opacity-60')}><StatusPill setup={setup} statusKey={item.statusKey} prefix="Status: " />{item.undone ? <span className="sr-only"> (taken back)</span> : null}</div> : null}
                </div>
                <p className="shrink-0 text-xs text-muted-foreground sm:text-right"><time dateTime={item.at}>{whenText(item.at)}</time>{item.by ? <><span className="sm:hidden">, </span><span className="sm:block">{item.by}</span></> : null}</p>
              </div>
            </li>
          );
        })}
      </ol>
    </Panel>
  );
}
