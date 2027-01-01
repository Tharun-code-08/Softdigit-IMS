import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { KIND } from '../care/words';
import { Panel, StatusPill } from '../components/bits';
import { money } from '../deals/DealList';
import { stageName } from '../deals/StageMove';
import type { CustomerParts, Part, Setup } from '../types';
import { dayText, plainDayText } from '../when';
import { count } from '../words';

const COMPLAINT: Record<string, string> = { OPEN: 'Open', WORKING: 'Being worked on', SOLVED: 'Solved' };
const LINE: Record<string, string> = { INVOICE: 'Invoice', PAYMENT: 'Payment', CREDIT_NOTE: 'Credit note', REFUND: 'Refund', OPENING_BALANCE: 'Opening balance', OPENING_BALANCE_REVERSAL: 'Opening balance reversed' };

function Row({ children, end }: { children: ReactNode; end?: ReactNode }) {
  return <li className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 first:pt-0 last:pb-0">{children}{end ? <span className="ml-auto text-right">{end}</span> : null}</li>;
}
const Small = ({ children }: { children: ReactNode }) => <span className="text-xs text-muted-foreground">{children}</span>;

/** One part: its newest rows, and how many there are. An empty one, and one this person may not open, is not shown. */
function PartPanel<T extends { id: string }>({ title, part, action, row }: { title: string; part: Part<T> | null; action?: ReactNode; row: (one: T) => ReactNode }) {
  if (!part || part.total === 0) return null;
  return (
    <Panel title={`${title} (${part.total})`} action={action}>
      <ul className="divide-y divide-border text-sm">{part.items.map(row)}</ul>
      {part.total > part.items.length ? <p className="mt-2 text-xs text-muted-foreground">The newest {part.items.length} are shown.</p> : null}
    </Panel>
  );
}
const open = (to: string, label: string) => <Button asChild size="sm" variant="ghost"><Link to={to}>{label}</Link></Button>;

/** What is being sold, was sold and is owed: the wide column. `many` names the person of each lead. */
export function SalesParts({ parts, setup, many }: { parts: CustomerParts; setup: Setup | undefined; many: boolean }) {
  // Named in one line: an empty box for each would push the rest off a phone's screen.
  const nothing = ([['lead', parts.leads], ['deal', parts.deals], ['quotation', parts.quotations], ['order', parts.orders]] as const).flatMap(([name, part]) => (part?.total === 0 ? [`no ${name}`] : []));
  return (
    <>
      <PartPanel title="Leads" part={parts.leads} row={(one) => (
        <Row key={one.id} end={<Small>{[one.owner ?? 'Unassigned', dayText(one.createdAt)].join(', ')}</Small>}>
          <Link to={`/crm/leads/${one.id}`} className="font-medium text-primary hover:underline">{one.need || 'Lead without a need'}</Link>
          <StatusPill setup={setup} statusKey={one.statusKey} kind={one.statusKind} />
          {many ? <Small>{one.person}</Small> : null}
        </Row>
      )} />
      <PartPanel title="Deals" part={parts.deals} row={(one) => (
        <Row key={one.id} end={<span className="tabular-nums">{money(one.value)}</span>}>
          <Link to={`/crm/deals/${one.id}`} className="font-medium text-primary hover:underline">{one.title}</Link>
          <span className="text-muted-foreground">{stageName(setup, one)}</span>
        </Row>
      )} />
      <PartPanel title="Quotations" part={parts.quotations} action={open('/quotations', 'Open Price quotes')} row={(one) => (
        <Row key={one.id} end={<span className="tabular-nums">{money(one.total)}</span>}><span className="font-medium">{one.number}</span><StatusBadge status={one.status} /><Small>{dayText(one.createdAt)}</Small></Row>
      )} />
      <PartPanel title="Orders" part={parts.orders} action={open('/sales-orders', 'Open Sales orders')} row={(one) => (
        <Row key={one.id} end={<span className="tabular-nums">{money(one.total)}</span>}><span className="font-medium">{one.number}</span><StatusBadge status={one.status} /><Small>{plainDayText(one.createdAt.slice(0, 10))}</Small></Row>
      )} />
      {parts.money ? <Money parts={parts.money} /> : null}
      {nothing.length > 0 ? <p className="px-1 text-sm text-muted-foreground">There is {nothing.length > 1 ? `${nothing.slice(0, -1).join(', ')} and ${nothing[nothing.length - 1]}` : nothing[0]} yet.</p> : null}
    </>
  );
}

/** From the statement in Accounting, which is where anything about it is done. */
function Money({ parts }: { parts: NonNullable<CustomerParts['money']> }) {
  const balance = Number(parts.balance);
  // The statement is a page of its own, with a right of its own.
  const mayOpen = hasPermission(useAuthStore((state) => state.user), 'report:view');
  return (
    <Panel title="Money" action={parts.customerId && mayOpen ? open(`/statements?customer=${parts.customerId}`, 'Open the statement') : undefined}>
      {parts.balance === null ? <p className="text-sm text-muted-foreground">There are too many customers in this company to add up here. Open their statements in Accounting.</p> : (
        <>
          <p className="mb-3 text-sm">{balance > 0 ? 'They owe' : balance < 0 ? 'We owe them' : 'Nothing is owed'}{balance === 0 ? '' : <> <span className="font-semibold tabular-nums">{money(String(Math.abs(balance)))}</span></>}</p>
          <ul className="divide-y divide-border text-sm">
            {parts.entries.map((one) => (
              <Row key={`${one.type} ${one.id}`} end={<span className="tabular-nums">{Number(one.amount) < 0 ? '− ' : ''}{money(String(Math.abs(Number(one.amount))))}</span>}>
                <span className="font-medium">{LINE[one.type] ?? one.type}</span><span className="text-muted-foreground">{one.reference}</span><Small>{plainDayText(one.date.slice(0, 10))}</Small>
              </Row>
            ))}
          </ul>
        </>
      )}
    </Panel>
  );
}

/** What they say and what is to be done for them: the narrow column. */
export function ServiceParts({ parts }: { parts: CustomerParts }) {
  const toCare = open('/crm/people?view=care', 'Open After the sale');
  return (
    <>
      <PartPanel title="Chats" part={parts.chats} row={(one) => (
        <Row key={one.id} end={<Small>{dayText(one.lastMessageAt)}</Small>}>
          <Link to={`/crm/inbox/${one.id}`} className="font-medium text-primary hover:underline">{one.channel === 'EMAIL' ? 'Email' : 'WhatsApp'}</Link>
          <Small>{one.handedOver ? 'Handed to another shop' : one.state === 'RESOLVED' ? 'Done' : 'Open'}</Small>
        </Row>
      )} />
      <PartPanel title="Complaints" part={parts.complaints} action={toCare} row={(one) => (
        <Row key={one.id} end={<Small>{dayText(one.createdAt)}</Small>}><span className={one.state === 'SOLVED' ? 'text-muted-foreground' : 'font-medium'}>{COMPLAINT[one.state] ?? one.state}</span><span className="w-full wrap-anywhere">{one.text}</span></Row>
      )} />
      <PartPanel title="To do after a sale" part={parts.care} action={toCare} row={(one) => (
        <Row key={one.id} end={one.aboutDate ? <Small>{plainDayText(one.aboutDate.slice(0, 10))}</Small> : undefined}><span className="font-medium">{KIND[one.kind]?.name ?? one.kind}</span><span className="text-muted-foreground">{one.about}</span></Row>
      )} />
    </>
  );
}

/** What is open now, in one line. */
export function inShort({ leads, deals, complaints }: CustomerParts): string {
  const worth = Number(deals?.worth ?? 0);
  return [
    leads.open ? count(leads.open, 'open lead') : '',
    deals?.open ? `${count(deals.open, 'open deal')}${worth > 0 ? ` worth ${money(String(worth))}` : ''}` : '',
    complaints?.open ? count(complaints.open, 'open complaint') : '',
  ].filter(Boolean).join(', ');
}
