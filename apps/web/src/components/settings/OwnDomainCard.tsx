import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Copy } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useConfirm } from '@/hooks/use-confirm';
import {
  useCheckOwnDomain,
  useConnectOwnDomain,
  useDisconnectOwnDomain,
  useEmailSenders,
  useRestartOwnDomain,
  type OwnDomainRecord,
  type OwnDomainSetup,
} from '@/hooks/use-email-senders';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDateTime } from '@/lib/format-money';
import { planDisplayName } from '@/lib/plans';
import { useWorkspacePricingVersion } from '@/store/pricingStore';

async function copyText(value: string, label: string) {
  try {
    await navigator.clipboard.writeText(value);
    toast.success(`${label} copied`);
  } catch {
    toast.error(`Could not copy ${label.toLowerCase()}`);
  }
}

const PURPOSE: Record<OwnDomainRecord['purpose'], string> = {
  dkim: 'Proves the email is from you',
  mail_from_mx: 'Bounce handling (MX)',
  mail_from_spf: 'Bounce handling (SPF)',
  dmarc: 'Tells inboxes what to do with fake mail',
};

function statusBadge(status: OwnDomainSetup['status']) {
  if (status === 'verified') return <Badge variant="success">Verified</Badge>;
  if (status === 'failed') return <Badge variant="destructive">Not found</Badge>;
  return <Badge variant="secondary">Waiting for DNS</Badge>;
}

/** One line of a DNS record: its label, the text (breaks anywhere, names are long) and a copy button. */
function RecordField({ label, text, copy, copyLabel, aria }: { label: string; text: string; copy: string; copyLabel: string; aria: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <div className="flex items-start gap-1">
        <code className="min-w-0 break-all text-xs">{text}</code>
        <Button type="button" variant="ghost" size="icon" className="h-6 w-6 shrink-0" aria-label={aria} onClick={() => copyText(copy, copyLabel)}>
          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

/** Stacked, not a table: the card sits in a narrow column and the names are far longer than it is wide. */
function RecordRow({ record }: { record: OwnDomainRecord }) {
  const value = record.priority != null ? `${record.priority} ${record.value}` : record.value;
  return (
    <li className="space-y-1.5 border-t py-3 first:border-t-0 first:pt-0">
      <div className="flex flex-wrap items-center gap-x-2 text-xs">
        <span className="rounded border px-1.5 py-0.5 font-mono">{record.type}</span>
        <span className="text-muted-foreground">{PURPOSE[record.purpose]}</span>
      </div>
      <RecordField label="Name" text={record.host} copy={record.host} copyLabel="Host name" aria={`Copy host ${record.host}`} />
      <RecordField label="Value" text={value} copy={record.value} copyLabel="Value" aria={`Copy value for ${record.host}`} />
    </li>
  );
}

function RecordsTable({ records, caption }: { records: OwnDomainRecord[]; caption: string }) {
  if (records.length === 0) return null;
  return (
    <div>
      <p className="pb-2 text-xs font-medium uppercase text-muted-foreground">{caption}</p>
      <ul aria-label={caption}>
        {records.map((record) => (
          <RecordRow key={`${record.purpose}-${record.host}`} record={record} />
        ))}
      </ul>
    </div>
  );
}

function DomainSetup({ setup, canManage }: { setup: OwnDomainSetup; canManage: boolean }) {
  const check = useCheckOwnDomain();
  const disconnect = useDisconnectOwnDomain();
  const restart = useRestartOwnDomain();
  const { confirm, confirmDialog } = useConfirm();
  const required = setup.records.filter((r) => r.required);
  const optional = setup.records.filter((r) => !r.required);

  const checkNow = async () => {
    try {
      const next = await check.mutateAsync(setup.domain);
      if (next.status === 'verified') toast.success(`${setup.domain} is verified`);
      else toast.message('Not verified yet. DNS changes can take a few hours.');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not check this domain'));
    }
  };

  const startAgain = async () => {
    try {
      await restart.mutateAsync(setup.domain);
      toast.success('Fresh records are ready. Publish them, then check again.');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not start this domain again'));
    }
  };

  const remove = async () => {
    const ok = await confirm({
      title: `Disconnect ${setup.domain}?`,
      description: 'Emails stop going out from addresses on this domain, and go out from the SoftdigitIMS address instead. Your DNS records are not touched.',
      confirmLabel: 'Disconnect',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await disconnect.mutateAsync(setup.domain);
      toast.success(`${setup.domain} disconnected`);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not disconnect this domain'));
    }
  };

  return (
    <div className="space-y-3 rounded-lg border p-4" data-testid={`own-domain-${setup.domain}`}>
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-medium">{setup.domain}</span>
          {statusBadge(setup.status)}
        </div>
        {canManage ? (
          <div className="flex gap-2">
            {setup.status !== 'verified' ? (
              <Button size="sm" onClick={checkNow} disabled={check.isPending}>
                {check.isPending ? 'Checking…' : 'Check now'}
              </Button>
            ) : null}
            {setup.status === 'failed' ? (
              <Button size="sm" variant="outline" onClick={startAgain} disabled={restart.isPending}>
                {restart.isPending ? 'Starting…' : 'Start again'}
              </Button>
            ) : null}
            <Button size="sm" variant="outline" onClick={remove} disabled={disconnect.isPending}>
              Disconnect
            </Button>
          </div>
        ) : null}
      </div>

      {setup.status === 'failed' && setup.error ? <p role="alert" className="text-sm text-destructive">{setup.error}</p> : null}
      {setup.status === 'verified' ? (
        <p className="text-sm text-muted-foreground">
          Verified. Add an address on {setup.domain} under Sender Email Preferences below, and your emails go out from it with no mail server to set up.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            Add these three records where your domain&apos;s DNS is managed (your domain registrar or hosting provider). We check every few minutes and switch it on as soon as they are found.
          </p>
          <RecordsTable records={required} caption="Required: DKIM" />
        </>
      )}
      {optional.length > 0 ? (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">Recommended records</summary>
          <p className="my-2 text-muted-foreground">
            Not needed to start sending. They keep bounces and spam checks aligned with your domain. DMARC starts in monitor-only mode (<code>p=none</code>): nothing is rejected.
          </p>
          <RecordsTable records={optional} caption="Recommended" />
        </details>
      ) : null}
      {setup.checkedAt ? <p className="text-xs text-muted-foreground">Last checked {formatRegionalDateTime(setup.checkedAt)}</p> : null}
    </div>
  );
}

function ConnectForm() {
  const connect = useConnectOwnDomain();
  const [domain, setDomain] = useState('');
  const submit = async () => {
    try {
      const setup = await connect.mutateAsync(domain.trim());
      toast.success(`Publish the records for ${setup.domain}, then check it`);
      setDomain('');
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not connect this domain'));
    }
  };
  return (
    <div className="space-y-1.5">
      <Label htmlFor="own-domain-name">Your domain</Label>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          id="own-domain-name"
          className="max-w-72"
          value={domain}
          autoComplete="off"
          spellCheck={false}
          placeholder="yourshop.in"
          onChange={(event) => setDomain(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && domain.trim().length >= 3 && !connect.isPending) void submit();
          }}
        />
        <Button size="sm" onClick={submit} disabled={domain.trim().length < 3 || connect.isPending}>
          {connect.isPending ? 'Connecting…' : 'Connect domain'}
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">A domain you own, not a mail service such as Gmail. It can belong to one workspace only.</p>
    </div>
  );
}

/**
 * Sending from the workspace's own domain (mail plan 3.2): quotes, invoices and reminders go out as
 * accounts@yourshop.in through SoftdigitIMS, with no mail server to connect. Hidden until the platform
 * has switched the feature on.
 */
export function OwnDomainCard() {
  const { data } = useEmailSenders();
  const pricingVersion = useWorkspacePricingVersion();
  const feature = data?.ownDomainSending;
  if (!feature?.enabled) return null;
  const connected = (data?.customDomains ?? []).filter((d) => d.method === 'ses_dkim' && d.ownDomain);

  return (
    <Card data-testid="own-domain">
      <CardHeader>
        <CardTitle>Send from your own domain</CardTitle>
        <CardDescription>
          Emails to your customers go out as an address on your domain, such as accounts@yourshop.in, through SoftdigitIMS. Publish three DNS records and we confirm them; there is no mail server to connect.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {connected.map((d) => (
          <DomainSetup key={d.id} setup={d.ownDomain!} canManage={feature.canConnect} />
        ))}
        {!feature.allowed ? (
          <div className="space-y-3 text-muted-foreground">
            <p>Sending from your own domain is part of the {planDisplayName('PRO', pricingVersion)} and {planDisplayName('PLUS', pricingVersion)} plans.</p>
            <Button asChild variant="outline" size="sm">
              <Link to="/upgrade">Upgrade</Link>
            </Button>
          </div>
        ) : feature.canConnect ? (
          <ConnectForm />
        ) : (
          <p className="text-muted-foreground">Only the workspace owner can connect a domain.</p>
        )}
      </CardContent>
    </Card>
  );
}
