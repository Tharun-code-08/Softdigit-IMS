import { Link, useNavigate } from 'react-router-dom';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import type { BoardColumn, Lead, Setup } from '../types';
import { companyLine, sourceName } from '../words';
import { AiPills, Avatar, Due, StatusPill } from './bits';

type TakeProps = {
  /** Left out for somebody who may not work on leads. */
  onTake?: (lead: Lead) => void;
  /** The lead being taken right now. */
  taking: string | null;
};

function Owner({ lead, onTake, taking }: { lead: Lead } & TakeProps) {
  if (lead.owner) return <>{lead.owner.name}</>;
  // A lead of the company list needs a shop before somebody can have it.
  if (!onTake || !lead.shop) return <span className="text-muted-foreground">Unassigned</span>;
  return <Button type="button" variant="outline" size="sm" loading={taking === lead.id} disabled={taking !== null} aria-label={`Take it: ${lead.name}`} onClick={() => onTake(lead)}>Take it</Button>;
}

export function LeadTable({ leads, setup, showShop, ...take }: { leads: Lead[]; setup: Setup | undefined; showShop: boolean } & TakeProps) {
  const navigate = useNavigate();
  return (
    <Table>
      <TableHeader>
        <TableRow>
          <TableHead>Lead</TableHead><TableHead data-mobile-cell="wide">Needs</TableHead><TableHead>Status</TableHead><TableHead>Source</TableHead><TableHead>Owner</TableHead><TableHead>Next follow-up</TableHead>
          {showShop ? <TableHead>Shop</TableHead> : null}
        </TableRow>
      </TableHeader>
      <TableBody>
        {leads.map((lead) => (
          <TableRow key={lead.id} onOpen={() => navigate(`/crm/leads/${lead.id}`)}>
            <TableCell>
              <div className="flex items-center gap-3">
                <Avatar name={lead.name} />
                <span className="min-w-0">
                  <Link to={`/crm/leads/${lead.id}`} className="font-medium hover:underline">{lead.name}</Link>
                  <span className="block text-xs font-normal text-muted-foreground">{companyLine(lead)}</span>
                  <AiPills lead={lead} />
                </span>
              </div>
            </TableCell>
            <TableCell className="max-w-72"><span className="line-clamp-2">{lead.need || '–'}</span></TableCell>
            <TableCell><StatusPill setup={setup} statusKey={lead.statusKey} kind={lead.statusKind} /></TableCell>
            <TableCell>{sourceName(setup, lead.sourceKey)}</TableCell>
            <TableCell><Owner lead={lead} {...take} /></TableCell>
            <TableCell><Due at={lead.nextFollowUpAt} /></TableCell>
            {showShop ? <TableCell>{lead.shop?.name ?? <span className="text-muted-foreground">No shop yet</span>}</TableCell> : null}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

/** One column per status. The columns scroll in their own box, so the page itself never moves sideways. */
export function LeadBoard({ columns }: { columns: BoardColumn[] }) {
  return (
    <div className="overflow-x-auto pb-2" role="group" aria-label="Leads by status" tabIndex={0}>
      <div className="flex w-max min-w-full gap-3">
        {columns.map((column) => (
          <section key={column.key} aria-label={`${column.name}, ${column.total}`} className="w-64 flex-1 shrink-0 rounded-xl border border-border bg-muted/40 p-2.5">
            <h2 className="mb-2 flex items-center justify-between px-1 text-sm font-semibold">{column.name}<span className="font-normal text-muted-foreground">{column.total}</span></h2>
            <ul className="space-y-2">
              {column.items.map((lead) => (
                <li key={lead.id}>
                  <Link to={`/crm/leads/${lead.id}`} className="block rounded-lg border border-border bg-card p-3 text-sm hover:border-foreground/40 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
                    <span className="font-medium">{lead.name}</span>
                    {lead.need ? <span className="mt-0.5 line-clamp-2 text-muted-foreground">{lead.need}</span> : null}
                    <AiPills lead={lead} />
                    <span className="mt-2 flex flex-wrap items-center justify-between gap-x-3 text-xs"><Due at={lead.nextFollowUpAt} /><span className="text-muted-foreground">{lead.owner?.name ?? 'Unassigned'}</span></span>
                  </Link>
                </li>
              ))}
            </ul>
            {column.total > column.items.length ? <p className="mt-2 px-1 text-xs text-muted-foreground">The newest {column.items.length} are shown. The list has all of them.</p> : null}
          </section>
        ))}
      </div>
    </div>
  );
}
