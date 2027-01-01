import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { StatusBadge } from '@/components/shared';
import { Button } from '@/components/ui/button';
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

/** One part: its newest rows, and how many there are. A part this person may not open is not shown at all. */
function PartPanel<T extends { id: string }>({ title, part, nothing, action, row }: { title: string; part: Part<T> | null; nothing: string; action?: ReactNode; row: (one: T) => ReactNode }) {
  if (!part) return null;
  return (
    <Panel title={part.total > 0 ? `${title} (${part.total})` : title} action={action}>
      {part.total === 0 ? <p className="text-sm text-muted-foreground">{nothing}</p> : <ul className="divide-y divide-border text-sm">{part.items.map(row)}</ul>}
      {part.total > part.items.length ? <p className="mt-2 text-xs text-muted-foreground">The newest {part.items.length} are shown.</p> : null}
    </Panel>
  );
}
const open = (to: string, label: string) => <Button asChild size="sm" variant="ghost"><Link to={to}>{label}</Link></Button>;

/** What is being sold, was sold and is owed: the wide column. `many` names the person of each lead. */
export function SalesParts({ parts, setup, many, addLead }: { parts: CustomerParts; setup: Setup | undefined; many: boolean; addLead?: ReactNode }) {
  return (
    <>
      <PartPanel title="Leads" part={parts.leads} nothing="No lead yet." action={addLead} row={(one) => (
        <Row key={one.id} end={<Small>{[one.owner ?? 'Unassigned', dayText(one.createdAt)].join(', ')}</Small>}>
          <Link to={`/crm/leads/${one.id}`} className="font-medium text-primary hover:underline">{one.need || 'Lead without a need'}</Link>
          <StatusPill setup={setup} statusKey={one.statusKey} kind={one.statusKind} />
          {many ? <Small>{one.person}</Small> : null}
        </Row>
      )} />
      <PartPanel title="Deals" part={parts.deals} nothing="No deal yet." row={(one) => (
        <Row key={one.id} end={<span className="tabular-nums">{money(one.value)}</span>}>
          <Link to={`/crm/deals/${one.id}`} className="font-medium text-primary hover:underline">{one.title}</Link>
          <span className="text-muted-foreground">{stageName(setup, one)}</span>
        </Row>
      )} />
      <PartPanel title="Quotations" part={parts.quotations} nothing="No quotation yet." action={open('/quotations', 'Open Price quotes')} row={(one) => (
        <Row key={one.id} end={<span className="tabular-nums">{money(one.total)}</span>}><span className="font-medium">{one.number}</span><StatusBadge status={one.status} /><Small>{dayText(one.createdAt)}</Small></Row>
      )} />
      <PartPanel title="Orders" part={parts.orders} nothing="No order yet." action={open('/sales-orders', 'Open Sales orders')} row={(one) => (
        <Row key={one.id} end={<span className="tabular-nums">{money(one.total)}</span>}><span className="font-medium">{one.number}</span><StatusBadge status={one.status} /><Small>{plainDayText(one.createdAt.slice(0, 10))}</Small></Row>
      )} />
      {parts.money ? <Money parts={parts.money} /> : null}
    </>
  );
}

/** From the statement in Accounting, which is where anything about it is done. */
function Money({ parts }: { parts: NonNullable<CustomerParts['money']> }) {
  const balance = Number(parts.balance);
  return (
    <Panel title="Money" action={parts.customerId ? open(`/statements?customer=${parts.customerId}`, 'Open the statement') : undefined}>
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
      <PartPanel title="Chats" part={parts.chats} nothing="No chat yet." row={(one) => (
        <Row key={one.id} end={<Small>{dayText(one.lastMessageAt)}</Small>}>
          <Link to={`/crm/inbox/${one.id}`} className="font-medium text-primary hover:underline">{one.channel === 'EMAIL' ? 'Email' : 'WhatsApp'}</Link>
          <Small>{one.handedOver ? 'Handed to another shop' : one.state === 'RESOLVED' ? 'Done' : 'Open'}</Small>
        </Row>
      )} />
      <PartPanel title="Complaints" part={parts.complaints} nothing="No complaint." action={parts.complaints?.total ? toCare : undefined} row={(one) => (
        <Row key={one.id} end={<Small>{dayText(one.createdAt)}</Small>}><span className={one.state === 'SOLVED' ? 'text-muted-foreground' : 'font-medium'}>{COMPLAINT[one.state] ?? one.state}</span><span className="w-full wrap-anywhere">{one.text}</span></Row>
      )} />
      {parts.care?.total ? (
        <PartPanel title="To do after a sale" part={parts.care} nothing="" action={toCare} row={(one) => (
          <Row key={one.id} end={one.aboutDate ? <Small>{plainDayText(one.aboutDate.slice(0, 10))}</Small> : undefined}><span className="font-medium">{KIND[one.kind]?.name ?? one.kind}</span><span className="text-muted-foreground">{one.about}</span></Row>
        )} />
      ) : null}
    </>
  );
}

/** What is open now, in one line. */
export function inShort(parts: CustomerParts): string {
  const open = (kinds: string[]) => parts.leads.items.filter((one) => !kinds.includes(one.statusKind)).length;
  const deals = parts.deals?.items.filter((one) => one.stageKind === 'OPEN') ?? [];
  const worth = deals.reduce((sum, one) => sum + Number(one.value ?? 0), 0);
  const complaints = parts.complaints?.items.filter((one) => one.state !== 'SOLVED').length ?? 0;
  const leads = open(['CLOSED', 'CONVERTED']);
  return [leads ? count(leads, 'open lead') : '', deals.length ? `${count(deals.length, 'open deal')}${worth > 0 ? ` worth ${money(String(worth))}` : ''}` : '', complaints ? count(complaints, 'open complaint') : ''].filter(Boolean).join(', ');
}
