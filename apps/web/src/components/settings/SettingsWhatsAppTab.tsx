import { useEffect, useMemo, useState } from 'react';
import { useConfirm } from '@/hooks/use-confirm';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Check,
  Copy,
  Loader2,
  MessageCircle,
  ShieldCheck,
  Smartphone,
  Trash2,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { formatRegionalDateTime } from '@/lib/format-money';
import { useAuthStore } from '@/store/authStore';
import { isOrgAdminUser } from '@/lib/roles';
import { WhatsAppBusinessCard } from './WhatsAppBusinessCard';
import { WhatsAppDocumentsIntakeCard } from './WhatsAppDocumentsIntakeCard';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

type LinkToken = {
  token: string;
  expiresAt: string;
  instructions: string;
  /** Softdigit's assistant number as people dial it; null when it could not be read. */
  platformNumber: string | null;
  /** Opens WhatsApp with "LINK <code>" already typed to the assistant. */
  waLink: string | null;
  qrCodeDataUrl: string | null;
};

type LinkedDevice = {
  id: string;
  phoneNumber: string;
  nickname: string | null;
  deviceType: string | null;
  status: 'ACTIVE' | 'REVOKED';
  linkedAt: string;
  lastSeenAt: string | null;
};

function maskPhone(phone: string) {
  if (phone.length <= 4) return phone;
  return `+${'X'.repeat(phone.length - 4)}${phone.slice(-4)}`;
}

function formatDate(value: string | null) {
  if (!value) return 'Never';
  return formatRegionalDateTime(value);
}

function useCountdown(expiresAt: string | null) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!expiresAt) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  if (!expiresAt) return null;
  const remainingMs = new Date(expiresAt).getTime() - now;
  if (remainingMs <= 0) return { expired: true as const, label: '00:00' };
  const totalSeconds = Math.floor(remainingMs / 1000);
  const minutes = String(Math.floor(totalSeconds / 60)).padStart(2, '0');
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return { expired: false as const, label: `${minutes}:${seconds}` };
}

export function SettingsWhatsAppTab() {
  const queryClient = useQueryClient();
  const canManage = useAuthStore((s) => isOrgAdminUser(s.user) || Boolean(s.user?.permissions?.includes('settings:write')));
  const [linkToken, setLinkToken] = useState<LinkToken | null>(null);
  const [copied, setCopied] = useState<'message' | 'number' | null>(null);

  const devicesQuery = useQuery({
    queryKey: ['whatsapp', 'devices'],
    queryFn: async () => {
      const res = await api.get('/agent-platform/whatsapp/link/devices');
      return apiData(res) as LinkedDevice[];
    },
    // While a code is outstanding, poll so the table reflects the link the
    // moment the user texts LINK from their phone.
    refetchInterval: linkToken ? 5000 : false,
  });

  const generate = useMutation({
    mutationFn: async () => {
      const res = await api.post('/agent-platform/whatsapp/link/generate');
      return apiData(res) as LinkToken;
    },
    onSuccess: (data) => {
      setLinkToken(data);
      setCopied(null);
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to generate link code')),
  });

  const { confirm, confirmDialog } = useConfirm();
  const revoke = useOptimisticMutation({
    mutationFn: async (deviceId: string) => {
      await api.delete(`/agent-platform/whatsapp/link/devices/${deviceId}`);
    },
    optimistic: (deviceId) => removeIn(['whatsapp', 'devices'], deviceId),
    onSuccess: () => {
      toast.success('Device removed. Its next message will be rejected.');
      void queryClient.invalidateQueries({ queryKey: ['whatsapp', 'devices'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Failed to remove device')),
  });

  const countdown = useCountdown(linkToken?.expiresAt ?? null);
  const devices = useMemo(() => devicesQuery.data ?? [], [devicesQuery.data]);
  const activeDevices = useMemo(() => devices.filter((d) => d.status === 'ACTIVE'), [devices]);

  // Hide the code automatically once the phone gets linked.
  useEffect(() => {
    if (linkToken && activeDevices.length > 0 && devicesQuery.isFetched) {
      const newest = activeDevices[0];
      if (new Date(newest.linkedAt).getTime() > Date.now() - 60_000) {
        setLinkToken(null);
        toast.success(`WhatsApp ${maskPhone(newest.phoneNumber)} linked successfully`);
      }
    }
  }, [activeDevices, devicesQuery.isFetched, linkToken]);

  async function copy(what: 'message' | 'number') {
    if (!linkToken) return;
    const text = what === 'message' ? `LINK ${linkToken.token}` : (linkToken.platformNumber ?? '');
    try {
      await navigator.clipboard.writeText(text);
      setCopied(what);
      toast.success(what === 'message' ? 'Message copied. Paste it into the WhatsApp chat.' : 'Number copied.');
      setTimeout(() => setCopied(null), 2500);
    } catch {
      toast.error('Could not copy. Select the text and copy it instead.');
    }
  }

  const message = linkToken ? `LINK ${linkToken.token}` : '';
  const number = linkToken?.platformNumber ?? null;

  return (
    <div className="space-y-5">
      {confirmDialog}
      <WhatsAppBusinessCard canManage={canManage} />
      <WhatsAppDocumentsIntakeCard canManage={canManage} />
      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <MessageCircle className="h-4 w-4" />
            Link WhatsApp to the AI Assistant
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <p className="text-muted-foreground">
            Chat with the Softdigit AI Assistant on WhatsApp: ask about stock, sales and reorders in plain language.
            Link each number once. You send one message from the phone you want to use; no password is asked for
            inside WhatsApp.
          </p>

          {!linkToken || countdown?.expired ? (
            <div className="space-y-3">
              <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
                <li>Make a link code here (it works for 10 minutes).</li>
                <li>Send it to the Softdigit Assistant on WhatsApp from your phone.</li>
                <li>The Assistant replies “WhatsApp linked”. That number is now on your account.</li>
              </ol>
              {countdown?.expired && (
                <p className="text-sm text-amber-600 dark:text-amber-400">That code has expired. Make a new one.</p>
              )}
              <Button onClick={() => generate.mutate()} disabled={generate.isPending}>
                {generate.isPending ? (
                  <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                ) : (
                  <ShieldCheck className="mr-2 h-4 w-4" />
                )}
                Make a link code
              </Button>
            </div>
          ) : (
            <div className="space-y-4 rounded-xl border border-border bg-muted/40 p-4">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Your link code</p>
                  <p className="font-mono text-2xl font-semibold tracking-widest">{linkToken.token}</p>
                </div>
                <div className="text-right">
                  <p className="text-xs uppercase tracking-wide text-muted-foreground">Works for</p>
                  <p className="font-mono text-2xl font-semibold tabular-nums" aria-live="polite">{countdown?.label}</p>
                </div>
              </div>

              <ol className="space-y-4">
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">1</span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="font-medium">Open a chat with the Softdigit Assistant</p>
                    {linkToken.waLink ? (
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start">
                        <div className="space-y-1">
                          <Button asChild size="sm">
                            <a href={linkToken.waLink} target="_blank" rel="noopener noreferrer">
                              <MessageCircle className="mr-2 h-3.5 w-3.5" />
                              Open WhatsApp
                            </a>
                          </Button>
                          <p className="text-xs text-muted-foreground">On this phone: opens WhatsApp with the message already typed.</p>
                        </div>
                        {linkToken.qrCodeDataUrl && (
                          <div className="flex items-center gap-3">
                            <img loading="lazy" decoding="async" src={linkToken.qrCodeDataUrl} alt="QR code that opens the WhatsApp chat with the link message" className="h-28 w-28 rounded-lg border bg-white p-1" />
                            <p className="max-w-[12rem] text-xs text-muted-foreground">On a computer: scan this with your phone’s camera, then open it in WhatsApp.</p>
                          </div>
                        )}
                      </div>
                    ) : null}
                    {number ? (
                      <p className="text-xs text-muted-foreground">
                        Or start a chat yourself with{' '}
                        <span className="font-mono font-medium text-foreground">{number}</span>{' '}
                        <button type="button" className="underline" onClick={() => void copy('number')}>
                          {copied === 'number' ? 'Copied' : 'Copy number'}
                        </button>
                        . Save it as “Softdigit Assistant” to find it later.
                      </p>
                    ) : (
                      <p className="text-xs text-amber-700 dark:text-amber-400">
                        The assistant’s number could not be loaded right now. Try again in a minute, or contact Softdigit support for it.
                      </p>
                    )}
                  </div>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">2</span>
                  <div className="min-w-0 flex-1 space-y-2">
                    <p className="font-medium">Send this message, exactly as it is</p>
                    <div className="flex flex-wrap items-center gap-2">
                      <code className="rounded bg-muted px-2 py-1 font-mono text-base">{message}</code>
                      <Button variant="outline" size="sm" onClick={() => void copy('message')}>
                        {copied === 'message' ? <Check className="mr-2 h-3.5 w-3.5" /> : <Copy className="mr-2 h-3.5 w-3.5" />}
                        Copy message
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">Send it from the WhatsApp number you want to link.</p>
                  </div>
                </li>
                <li className="flex gap-3">
                  <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground">3</span>
                  <div className="min-w-0 flex-1 space-y-1">
                    <p className="font-medium">Wait for “✅ WhatsApp linked”</p>
                    <p className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Loader2 className="h-3.5 w-3.5 animate-spin" /> This page is watching and updates on its own once the number is linked.
                    </p>
                  </div>
                </li>
              </ol>

              <details className="rounded-lg border border-border bg-card p-3 text-xs">
                <summary className="cursor-pointer font-medium">It didn’t link?</summary>
                <ul className="mt-2 list-disc space-y-1 pl-4 text-muted-foreground">
                  <li>The Assistant replies if the code is wrong, used or expired. Make a new code and send it again.</li>
                  <li>Send the message as it is: the word LINK, a space, then the code.</li>
                  <li>A number can be linked to one account only. If it is on another Softdigit account, remove it there first.</li>
                  <li>Each account can link up to 5 numbers. Remove one below to add another.</li>
                  <li>You can make up to 5 codes an hour.</li>
                </ul>
              </details>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="max-w-2xl">
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Smartphone className="h-4 w-4" />
            Linked WhatsApp numbers
          </CardTitle>
        </CardHeader>
        <CardContent>
          {devicesQuery.isLoading ? (
            <div className="flex items-center gap-2 text-sm text-muted-foreground">
              <Loader2 className="h-4 w-4 animate-spin" /> Loading devices…
            </div>
          ) : activeDevices.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No WhatsApp numbers linked yet. Make a link code above to get started.
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Device</TableHead>
                  <TableHead>Linked</TableHead>
                  <TableHead>Last Active</TableHead>
                  <TableHead className="w-20" />
                </TableRow>
              </TableHeader>
              <TableBody>
                {activeDevices.map((device) => (
                  <TableRow key={device.id}>
                    <TableCell>
                      <div className="font-medium">
                        {device.nickname ?? maskPhone(device.phoneNumber)}
                      </div>
                      {device.nickname && (
                        <div className="text-xs text-muted-foreground">
                          {maskPhone(device.phoneNumber)}
                        </div>
                      )}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDate(device.linkedAt)}
                    </TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      {formatDate(device.lastSeenAt)}
                    </TableCell>
                    <TableCell>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-destructive hover:text-destructive"
                        disabled={revoke.isPending}
                        onClick={async () => {
                          const ok = await confirm({ title: 'Remove this device?', description: 'Its next message will be rejected.', confirmLabel: 'Remove device', variant: 'destructive' });
                          if (ok) revoke.mutate(device.id);
                        }}
                      >
                        <Trash2 className="mr-1 h-3.5 w-3.5" />
                        Remove
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
