import { toast } from 'sonner';
import { Loader2, MessageCircle, Send } from '@/components/ui/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import {
  useDocumentWhatsApp,
  useSendDocumentWhatsApp,
  type DocumentWhatsAppRow,
  type WhatsAppDocumentKind,
} from '@/hooks/use-document-whatsapp';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const STATUS: Record<string, { label: string; className: string }> = {
  QUEUED: { label: 'Sending', className: 'bg-amber-100 text-amber-900 border-amber-200 dark:bg-amber-500/15 dark:text-amber-300 dark:border-amber-500/30' },
  SENT: { label: 'Sent', className: 'bg-muted text-foreground border-border' },
  DELIVERED: { label: 'Delivered', className: 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-500/15 dark:text-emerald-300 dark:border-emerald-500/30' },
  READ: { label: 'Read', className: 'bg-sky-100 text-sky-800 border-sky-200 dark:bg-sky-500/15 dark:text-sky-300 dark:border-sky-500/30' },
  FAILED: { label: 'Failed', className: 'bg-red-100 text-red-800 border-red-200 dark:bg-red-500/15 dark:text-red-300 dark:border-red-500/30' },
  SKIPPED: { label: 'Not sent', className: 'bg-muted text-muted-foreground border-border' },
};

const TRIGGER: Record<string, string> = { AUTO: 'Automatic', MANUAL: 'Sent by hand', RESEND: 'Sent again' };

function when(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? null : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** The latest step a send reached, with its time: read, delivered, sent or queued. */
function progress(row: DocumentWhatsAppRow): string | null {
  if (row.readAt) return `Read ${when(row.readAt)}`;
  if (row.deliveredAt) return `Delivered ${when(row.deliveredAt)}`;
  if (row.sentAt) return `Sent ${when(row.sentAt)}`;
  return when(row.createdAt);
}

/**
 * A document's sends on the shop's WhatsApp number: each with its ticks (sent, delivered, read)
 * or why it did not go, and a button to send it now or again. Hidden when the workspace has no
 * number connected and nothing was ever sent.
 */
export function DocumentWhatsAppPanel({ kind, id, className }: { kind: WhatsAppDocumentKind; id: string; className?: string }) {
  const query = useDocumentWhatsApp(kind, id);
  const send = useSendDocumentWhatsApp(kind, id);
  const user = useAuthStore((s) => s.user);
  const canSend = hasPermission(user, 'shop:write') || hasPermission(user, 'billing:write');

  if (query.isLoading) {
    return (
      <Card className={cn('border-border/80', className)}>
        <CardContent className="space-y-2 pt-6">
          <Skeleton className="h-4 w-40" />
          <Skeleton className="h-4 w-full" />
        </CardContent>
      </Card>
    );
  }
  const data = query.data;
  if (!data || (!data.available && data.history.length === 0)) return null;
  const rows = data.history;
  const busy = send.isPending || rows.some((row) => row.status === 'QUEUED');

  return (
    <Card className={cn('border-border/80', className)} data-testid="document-whatsapp">
      <CardHeader className="flex flex-row items-center justify-between gap-3 space-y-0 pb-2">
        <CardTitle className="flex items-center gap-2 text-sm font-semibold">
          <MessageCircle className="h-4 w-4 text-muted-foreground" />
          WhatsApp
        </CardTitle>
        {data.available && canSend && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() =>
              send.mutate(undefined, {
                onSuccess: () => toast.success('Sending on WhatsApp'),
                onError: (err) => toast.error(getApiErrorMessage(err, 'Could not send on WhatsApp')),
              })
            }
          >
            {send.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Send className="mr-2 h-4 w-4" />}
            {rows.some((row) => row.status !== 'SKIPPED') ? 'Send again' : 'Send on WhatsApp'}
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Not sent on WhatsApp yet.</p>
        ) : (
          <ul className="divide-y text-sm">
            {rows.map((row) => {
              const status = STATUS[row.status] ?? { label: row.status, className: 'bg-muted text-foreground border-border' };
              return (
                <li key={row.id} className="space-y-1 py-2 first:pt-0 last:pb-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge variant="outline" className={status.className}>
                      {status.label}
                    </Badge>
                    <span className="text-muted-foreground">{row.recipient ?? 'No mobile number'}</span>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {TRIGGER[row.trigger] ?? row.trigger} · {progress(row)}
                    </span>
                  </div>
                  {row.lastError && (row.status === 'FAILED' || row.status === 'SKIPPED' || row.status === 'QUEUED') && (
                    <p className={cn('text-xs', row.status === 'FAILED' ? 'text-red-700 dark:text-red-400' : 'text-muted-foreground')}>{row.lastError}</p>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
