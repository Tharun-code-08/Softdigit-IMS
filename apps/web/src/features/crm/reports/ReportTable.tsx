import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney } from '@/lib/format-money';
import type { Report, ReportRecords } from '../types';
import { useReportRecords, type Behind } from './hooks';
import { formatRegionalDate } from '@/lib/format-money';

/** How the figures are counted, and which days. */
export const HowCounted = ({ report }: { report: Report }) => (
  <div className="mb-3 text-muted-foreground"><p className="text-sm">{report.formula}</p><p className="text-xs">{report.from ? `Days: ${formatRegionalDate(report.from)} to ${formatRegionalDate(report.to!)}` : `As on ${formatRegionalDate(report.asOf)}`}</p></div>
);

/** The figures of one report. Each opens the records it was counted from. */
export function ReportTable({ report }: { report: Report }) {
  const [behind, setBehind] = useState<Behind | null>(null);
  const open = (row: Report['rows'][number], key: string) => {
    const label = report.columns.find((one) => one.key === key)?.label ?? key;
    setBehind({ from: report.from ?? undefined, to: report.to ?? undefined, report: report.key, row: row.key, column: key, title: `${row.label}: ${label}` });
  };
  const noted = report.noteOpens && report.rows.find((row) => row.key === report.noteOpens?.row);
  if (report.rows.length === 0) return <p className="text-sm text-muted-foreground">Nothing to count yet.</p>;
  return (
    <>
      <Table>
        <TableHeader>
          <TableRow><TableHead><span className="sr-only">What</span></TableHead>{report.columns.map((column) => <TableHead key={column.key} className="text-right">{column.label}</TableHead>)}</TableRow>
        </TableHeader>
        <TableBody>
          {report.rows.map((row) => (
            <TableRow key={row.key}>
              <TableCell>{row.label}</TableCell>
              {report.columns.map((column) => {
                const value = row.values[column.key] ?? null;
                const text = value === null ? '–' : column.money || row.money ? formatMoney(value) : column.behind ? `${value}%` : String(value);
                return (
                  <TableCell key={column.key} className="text-right tabular-nums">
                    {column.opens && value ? (
                      <button type="button" className="rounded underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" aria-label={`${row.label}, ${column.label}: ${text}`} onClick={() => open(row, column.behind ?? column.key)}>{text}</button>
                    ) : text}
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
      {report.note ? (
        <p className="mt-2 text-sm text-muted-foreground">
          {noted ? <button type="button" className="rounded text-left underline underline-offset-4 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring" onClick={() => open(noted, report.noteOpens!.column)}>{report.note}</button> : report.note}
        </p>
      ) : null}
      {behind ? <Records key={`${behind.row} ${behind.column}`} behind={behind} onClose={() => setBehind(null)} /> : null}
    </>
  );
}

function Records({ behind, onClose }: { behind: Behind; onClose: () => void }) {
  const [page, setPage] = useState(1);
  const records = useReportRecords(behind, page);
  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader><DialogTitle>{behind.title}</DialogTitle><DialogDescription>The records this figure is counted from.</DialogDescription></DialogHeader>
        <QueryState query={records} what="records" rows={4} cols={2} isEmpty={(data) => data.total === 0}>{(data) => <Found data={data} onPage={setPage} />}</QueryState>
      </DialogContent>
    </Dialog>
  );
}

function Found({ data, onPage }: { data: ReportRecords; onPage: (page: number) => void }) {
  const pages = Math.ceil(data.total / data.limit);
  const rows = data.of === 'leads'
    ? data.items.map((one) => ({ id: one.id, to: `/crm/leads/${one.id}`, name: one.name, about: [one.need, one.owner?.name ?? 'Nobody yet'], end: '' }))
    : data.of === 'tickets'
      ? data.items.map((one) => ({ id: one.id, to: `/crm/people?view=care&part=complaints&ticket=${one.id}`, name: one.number ? `${one.number}: ${one.name}` : one.name, about: [one.text, one.owner ?? 'Nobody yet'], end: '' }))
      : data.items.map((one) => ({ id: one.id, to: `/crm/deals/${one.id}`, name: one.title, about: [one.contact.name, one.owner?.name ?? 'Nobody yet'], end: one.value === null ? '' : formatMoney(Number(one.value)) }));
  return (
    <>
      <p className="text-sm text-muted-foreground">{data.total} in all</p>
      <ul className="divide-y divide-border">
        {rows.map((row) => (
          <li key={row.id}>
            <Link to={row.to} className="flex items-center gap-3 py-2 text-sm">
              <span className="min-w-0 flex-1"><span className="block truncate font-medium">{row.name}</span><span className="block truncate text-muted-foreground">{row.about.filter(Boolean).join(' · ')}</span></span>
              <span className="shrink-0 tabular-nums">{row.end}</span>
            </Link>
          </li>
        ))}
      </ul>
      {pages > 1 ? (
        <div className="flex items-center justify-between gap-2">
          <Button type="button" variant="outline" size="sm" disabled={data.page <= 1} onClick={() => onPage(data.page - 1)}>Earlier</Button>
          <span className="text-sm text-muted-foreground">Page {data.page} of {pages}</span>
          <Button type="button" variant="outline" size="sm" disabled={data.page >= pages} onClick={() => onPage(data.page + 1)}>Next</Button>
        </div>
      ) : null}
    </>
  );
}
