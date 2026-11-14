import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useExtensionAudit } from '@/hooks/use-extensions';
import { OPERATION_LABEL, STATUS_LABEL, formatWhen } from './extension-format';

/** Lifecycle history: who did what, to which version, and whether it was refused. */
export function ExtensionAuditHistory({ extensionId, showExtension = false }: { extensionId?: string; showExtension?: boolean }) {
  const { data: events = [], isLoading, isError } = useExtensionAudit(extensionId);

  if (isLoading) return <p className="text-sm text-muted-foreground">Loading history…</p>;
  if (isError) return <p className="text-sm text-destructive">Could not load the extension history.</p>;
  if (!events.length) return <p className="text-sm text-muted-foreground">No extension changes yet.</p>;

  return (
    <Table aria-label="Extension history">
      <TableHeader>
        <TableRow>
          <TableHead>When</TableHead>
          {showExtension && <TableHead>Extension</TableHead>}
          <TableHead>Operation</TableHead>
          <TableHead>Version</TableHead>
          <TableHead>Status</TableHead>
          <TableHead>By</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {events.map((event) => {
          const errors = event.validation?.errors ?? [];
          const reason = typeof event.detail?.reason === 'string' ? event.detail.reason : null;
          return (
            <TableRow key={event.id}>
              <TableCell className="whitespace-nowrap text-sm">{formatWhen(event.createdAt)}</TableCell>
              {showExtension && <TableCell className="font-mono text-xs">{event.extensionId}</TableCell>}
              <TableCell>
                <div className="flex items-center gap-2">
                  <span className="text-sm font-medium">{OPERATION_LABEL[event.operation] ?? event.operation}</span>
                  {event.outcome === 'REJECTED' && <Badge variant="destructive">Refused</Badge>}
                </div>
                {event.outcome === 'REJECTED' && (errors.length > 0 || reason) && (
                  <p className="mt-1 text-xs text-muted-foreground">
                    {errors.length ? `${errors[0].code}: ${errors[0].message}${errors.length > 1 ? ` (+${errors.length - 1} more)` : ''}` : reason}
                  </p>
                )}
              </TableCell>
              <TableCell className="text-sm">
                {event.extensionVersion ?? '—'}
                {event.referenceVersion && <span className="text-muted-foreground"> (from {event.referenceVersion})</span>}
              </TableCell>
              <TableCell className="text-sm text-muted-foreground">
                {event.previousStatus ? STATUS_LABEL[event.previousStatus] : '—'} → {event.newStatus ? STATUS_LABEL[event.newStatus] : '—'}
              </TableCell>
              <TableCell className="text-sm">{event.actor?.name ?? event.actorId}</TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}
