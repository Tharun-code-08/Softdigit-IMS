import type { DragEvent } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney } from '@/lib/format-money';
import { Due } from '../components/bits';
import { Tick, TickAll } from '../many/Ticks';
import type { Selection } from '../many/selection';
import type { Deal, DealColumn, Setup } from '../types';
import { plainDayText } from '../when';
import { StageSelect, stageName } from './StageMove';

export const money = (value: string | null) => (value === null ? '' : formatMoney(Number(value)));
const who = (deal: Deal) => deal.contact.organisation ?? deal.contact.name;

type BoardProps = {
  columns: DealColumn[];
  /** The list of one stage, which the figures of a column open. */
  listOf: (stage: string) => string;
  setup: Setup | undefined;
  mayWrite: boolean;
  moving: boolean;
  onMove: (deal: Deal, stageKey: string) => void;
};

/** One column per stage. A card is dragged to another column, or moved with its stage choice. */
export function DealBoardView({ columns, setup, mayWrite, moving, onMove, listOf }: BoardProps) {
  const drop = (event: DragEvent, stageKey: string) => {
    event.preventDefault();
    const id = event.dataTransfer.getData('text/plain');
    const deal = columns.flatMap((one) => one.deals).find((one) => one.id === id);
    if (deal) onMove(deal, stageKey);
  };
  return (
    <div className="overflow-x-auto pb-2" role="group" aria-label="Deals by stage" tabIndex={0}>
      <div className="flex w-max min-w-full gap-3">
        {columns.map((column) => (
          <section key={column.key} aria-label={`${column.name}, ${column.count}`} className="w-64 flex-1 shrink-0 rounded-xl border border-border bg-muted/40 p-2.5"
            onDragOver={mayWrite ? (event) => event.preventDefault() : undefined} onDrop={mayWrite ? (event) => drop(event, column.key) : undefined}>
            <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">{column.name}<Link to={listOf(column.key)} aria-label={`All ${column.count} in ${column.name}`} className="font-normal text-muted-foreground underline underline-offset-4">{column.count}</Link></h2>
            {column.value === null ? null : <p className="mb-2 px-1 text-xs tabular-nums text-muted-foreground"><Link to={listOf(column.key)} className="underline underline-offset-4">{money(column.value)}</Link></p>}
            <ul className="space-y-2">
              {column.deals.map((deal) => (
                <li key={deal.id} draggable={mayWrite} onDragStart={(event) => event.dataTransfer.setData('text/plain', deal.id)} className="space-y-2 rounded-lg border border-border bg-card p-3 text-sm">
                  <Link to={`/crm/deals/${deal.id}`} draggable={false} className="block hover:underline">
                    <span className="font-medium">{deal.title}</span>
                    <span className="block text-muted-foreground">{who(deal)}</span>
                  </Link>
                  <p className="flex flex-wrap items-center justify-between gap-x-3 text-xs">
                    <span className="tabular-nums">{money(deal.value)}</span>
                    <span className="text-muted-foreground">{[deal.expectedOn ? plainDayText(deal.expectedOn) : '', deal.owner?.name ?? 'Unassigned'].filter(Boolean).join(', ')}</span>
                  </p>
                  {deal.nextFollowUpAt ? <p className="text-xs"><Due at={deal.nextFollowUpAt} /></p> : null}
                  {mayWrite ? <StageSelect deal={deal} setup={setup} label={`Move ${deal.title} to`} disabled={moving} onMove={onMove} className="w-full" /> : null}
                </li>
              ))}
            </ul>
            {column.count > column.deals.length ? <p className="mt-2 px-1 text-xs text-muted-foreground">The newest {column.deals.length} are shown. <Link to={listOf(column.key)} className="underline underline-offset-4">See all {column.count}</Link></p> : null}
          </section>
        ))}
      </div>
    </div>
  );
}

export function DealTable({ deals, setup, showShop, selection }: { deals: Deal[]; setup: Setup | undefined; showShop: boolean; selection?: Selection }) {
  const navigate = useNavigate();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          {selection ? <TickAll ids={deals.map((one) => one.id)} selection={selection} what="deals" /> : null}
          <TableHead>Deal</TableHead><TableHead data-mobile-cell="wide">Customer</TableHead><TableHead>Stage</TableHead><TableHead>Worth</TableHead><TableHead>Expected by</TableHead><TableHead>Next follow-up</TableHead><TableHead>Owner</TableHead>
          {showShop ? <TableHead>Shop</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {deals.map((deal) => (
          <TableRow key={deal.id} onOpen={() => navigate(`/crm/deals/${deal.id}`)}>
            {selection ? <Tick id={deal.id} name={deal.title} selection={selection} /> : null}
            <TableCell><Link to={`/crm/deals/${deal.id}`} className="font-medium hover:underline">{deal.title}</Link></TableCell>
            <TableCell>{who(deal)}</TableCell>
            <TableCell>{stageName(setup, deal)}</TableCell>
            <TableCell className="tabular-nums">{money(deal.value)}</TableCell>
            <TableCell>{deal.expectedOn ? plainDayText(deal.expectedOn) : ''}</TableCell>
            <TableCell><Due at={deal.nextFollowUpAt} /></TableCell>
            <TableCell>{deal.owner?.name ?? <span className="text-muted-foreground">Unassigned</span>}</TableCell>
            {showShop ? <TableCell>{deal.shop.name}</TableCell> : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
