import { useState } from 'react';
import { useConfirm } from '@/hooks/use-confirm';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Loader2, MessageCircle } from '@/components/ui/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Switch } from '@/components/ui/switch';
import {
  useConnectWhatsAppBusiness,
  useDisconnectWhatsAppBusiness,
  useUpdateWhatsAppDocuments,
  useWhatsAppBusiness,
  type WhatsAppBusinessOverview,
} from '@/hooks/use-whatsapp-business';
import { getApiErrorMessage } from '@/lib/api-error';
import { EmbeddedSignupCancelled, runEmbeddedSignup } from '@/lib/whatsapp-embedded-signup';
import { planDisplayName } from '@/lib/plans';
import { useWorkspacePricingVersion } from '@/store/pricingStore';

/**
 * Customer documents on WhatsApp. They go out from the workspace's own WhatsApp Business number,
 * connected once through Meta's own window (Meta then bills the shop's WhatsApp account for each
 * message), or from the default sender while it has none. Hidden until the server is set up.
 */
export function WhatsAppBusinessCard({ canManage }: { canManage: boolean }) {
  const { data } = useWhatsAppBusiness();
  const pricingVersion = useWorkspacePricingVersion();
  if (!data?.available) return null;
  // Set while documents go from a number that is not the workspace's own.
  const standIn = data.sendingFrom && !data.sendingFrom.own ? data.sendingFrom : null;

  return (
    <Card className="max-w-2xl" data-testid="whatsapp-business">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-base">
          <MessageCircle className="h-4 w-4" />
          WhatsApp for customers
        </CardTitle>
        <CardDescription>
          Send invoices, receipts and other documents to customers automatically{standIn ? ' on WhatsApp' : ', from your own WhatsApp Business number'}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5 text-sm">
        {!data.planAllowed ? (
          <div className="space-y-3 text-muted-foreground">
            <p>Sending documents on WhatsApp is part of the {planDisplayName('PRO', pricingVersion)} and {planDisplayName('PLUS', pricingVersion)} plans.</p>
            <Button asChild variant="outline" size="sm">
              <Link to="/upgrade">Upgrade</Link>
            </Button>
          </div>
        ) : (
          <>
            {standIn && (
              <p className="rounded-lg border p-3" data-testid="whatsapp-default-sender">
                Documents go from <span className="font-medium">{standIn.verifiedName ?? 'our shared number'}</span>
                {standIn.displayPhone ? ` (${standIn.displayPhone})` : ''}, a number SoftdigitIMS shares. Your business name is
                in each message.{data.connection ? ' SoftdigitIMS chose it for your workspace.' : ' Connect your own number to send under your own name.'}
              </p>
            )}
            <Connection overview={data} canManage={canManage} />
            {(data.connection || standIn) && <DocumentChoices overview={data} canManage={canManage} />}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Connection({ overview, canManage }: { overview: WhatsAppBusinessOverview; canManage: boolean }) {
  const connect = useConnectWhatsAppBusiness();
  const disconnect = useDisconnectWhatsAppBusiness();
  const { confirm, confirmDialog } = useConfirm();
  const [opening, setOpening] = useState(false);
  const busy = opening || connect.isPending;

  async function start(keepBusinessApp: boolean) {
    if (!overview.appId || !overview.configId) return;
    setOpening(true);
    try {
      const result = await runEmbeddedSignup({ appId: overview.appId, configId: overview.configId, keepBusinessApp });
      const connection = await connect.mutateAsync(result);
      if (connection.lastError) toast.warning(connection.lastError);
      else toast.success(`WhatsApp ${connection.displayPhone ?? ''} connected`.replace(/\s+/g, ' '));
    } catch (err) {
      if (err instanceof EmbeddedSignupCancelled) toast.message(err.message);
      else toast.error(getApiErrorMessage(err, err instanceof Error ? err.message : 'WhatsApp could not be connected'));
    } finally {
      setOpening(false);
    }
  }

  const connection = overview.connection;
  if (connection) {
    return (
      <div className="space-y-3">
        {confirmDialog}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3">
          <div>
            <p className="font-medium">{connection.verifiedName ?? 'Your WhatsApp Business number'}</p>
            <p className="text-muted-foreground">{connection.displayPhone ?? 'Phone number not shown yet'}</p>
          </div>
          <div className="flex items-center gap-2">
            {connection.lastError ? <Badge variant="destructive">Needs attention</Badge> : <Badge variant="secondary">Connected</Badge>}
            {connection.mode === 'COEXISTENCE' && <Badge variant="outline">Also in WhatsApp Business app</Badge>}
          </div>
        </div>
        {connection.lastError && (
          <p className="text-amber-700 dark:text-amber-400">
            {connection.lastError} Connect the number again to retry.
          </p>
        )}
        {canManage && (
          <div className="flex flex-wrap gap-2">
            {connection.lastError && (
              <Button size="sm" onClick={() => start(connection.mode === 'COEXISTENCE')} disabled={busy}>
                {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                Connect again
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              disabled={disconnect.isPending || busy}
              onClick={async () => {
                const description = overview.defaultSender
                  ? 'Documents will then go from the number SoftdigitIMS shares.'
                  : 'Customers will stop getting documents on WhatsApp.';
                const ok = await confirm({ title: 'Disconnect this number?', description, confirmLabel: 'Disconnect', variant: 'destructive' });
                if (!ok) return;
                disconnect.mutate(undefined, {
                  onSuccess: () => toast.success('WhatsApp disconnected'),
                  onError: (err) => toast.error(getApiErrorMessage(err, 'Could not disconnect')),
                });
              }}
            >
              Disconnect
            </Button>
          </div>
        )}
      </div>
    );
  }

  if (!canManage) {
    return <p className="text-muted-foreground">Your own WhatsApp number is not connected. An administrator can connect one here.</p>;
  }

  return (
    <div className="space-y-3">
      <p className="text-muted-foreground">
        Meta&apos;s window opens: sign in with Facebook, choose your business and verify the number. Meta charges your WhatsApp
        account for each message, so add a payment method there.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => start(true)} disabled={busy}>
          {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
          Use my WhatsApp Business app number
        </Button>
        <Button variant="outline" onClick={() => start(false)} disabled={busy}>
          Connect a new number
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        &ldquo;WhatsApp Business app number&rdquo; keeps the number working in the app on your phone. A new number is used only
        for sending from Softdigit.
      </p>
    </div>
  );
}

function DocumentChoices({ overview, canManage }: { overview: WhatsAppBusinessOverview; canManage: boolean }) {
  const update = useUpdateWhatsAppDocuments();
  const chosen = new Set(overview.documentKinds);

  function toggle(key: string, on: boolean) {
    const next = overview.documentOptions.map((option) => option.key).filter((k) => (k === key ? on : chosen.has(k)));
    update.mutate(next, { onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save')) });
  }

  return (
    <div className="space-y-3">
      <div>
        <p className="font-medium">Send automatically</p>
        <p className="text-muted-foreground">
          Chosen documents go to the customer&apos;s mobile number on WhatsApp, with the PDF, when they are created. Send only to
          customers who agreed to get messages from you on WhatsApp.
        </p>
      </div>
      <div className="divide-y rounded-lg border">
        {overview.documentOptions.map((option) => (
          <label key={option.key} className="flex items-center justify-between gap-3 px-3 py-2.5">
            <span className="space-y-0.5">
              <span className="block">{option.label}</span>
              {chosen.has(option.key) && <TemplateStatus template={overview.templates?.find((t) => t.kind === option.key)} />}
            </span>
            <Switch
              checked={chosen.has(option.key)}
              disabled={!canManage || update.isPending}
              onCheckedChange={(on) => toggle(option.key, on)}
              aria-label={option.label}
            />
          </label>
        ))}
      </div>
    </div>
  );
}

/** Where Meta's review of the kind's message template stands. Sending waits until it is approved. */
function TemplateStatus({ template }: { template?: { status: string; rejectedReason: string | null } }) {
  if (!template || template.status === 'PENDING' || template.status === 'IN_APPEAL') {
    return <span className="block text-xs text-muted-foreground">Waiting for Meta to approve the message</span>;
  }
  if (template.status === 'APPROVED') return <span className="block text-xs text-emerald-700 dark:text-emerald-400">Ready to send</span>;
  if (template.status === 'FAILED') {
    return <span className="block text-xs text-amber-700 dark:text-amber-400">Could not be set up at Meta yet; it is retried with the next document</span>;
  }
  return (
    <span className="block text-xs text-red-700 dark:text-red-400">
      Meta did not approve the message{template.rejectedReason ? ` (${template.rejectedReason})` : ''}
    </span>
  );
}
