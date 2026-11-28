import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import {
  useClaimWorkspaceMail,
  useUpdateWorkspaceMail,
  useWorkspaceMail,
  useWorkspaceMailAvailability,
  type WorkspaceMailAddress,
  type WorkspaceMailOverview,
} from '@/hooks/use-workspace-mail';
import { getApiErrorMessage } from '@/lib/api-error';

/** What the person typed, in the form a name is stored in. */
const normalize = (value: string) => value.trim().toLowerCase();

function useDebounced<T>(value: T, ms: number): T {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(value), ms);
    return () => clearTimeout(timer);
  }, [value, ms]);
  return debounced;
}

/**
 * The workspace's own address on the platform's mail domain: quotes, invoices and reminders go
 * from it with no mail server to connect. Hidden when the server has no mail domain for it.
 */
export function WorkspaceMailCard() {
  const { data } = useWorkspaceMail();
  if (!data?.available || !data.domain) return null;

  return (
    <Card data-testid="workspace-mail">
      <CardHeader>
        <CardTitle>Your Softdigit address</CardTitle>
        <CardDescription>
          Send quotes, invoices and reminders from your own address at {data.domain}. There is no mail server to connect.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        {data.address ? <CurrentAddress overview={data} address={data.address} /> : <NoAddress overview={data} />}
      </CardContent>
    </Card>
  );
}

function NoAddress({ overview }: { overview: WorkspaceMailOverview }) {
  if (!overview.planAllowed) {
    return (
      <div className="space-y-3 text-muted-foreground">
        <p>
          A Softdigit address is part of the Pro and Plus plans. On your current plan you can still connect your own mail
          server below.
        </p>
        <Button asChild variant="outline" size="sm">
          <Link to="/upgrade">Upgrade</Link>
        </Button>
      </div>
    );
  }
  if (!overview.canClaim) {
    return <p className="text-muted-foreground">Only the workspace owner can choose the address.</p>;
  }
  return <ClaimForm overview={overview} />;
}

function ClaimForm({ overview }: { overview: WorkspaceMailOverview }) {
  const claim = useClaimWorkspaceMail();
  const [name, setName] = useState(overview.suggestion);
  const [forwardTo, setForwardTo] = useState(overview.defaultForwardTo);
  const wanted = normalize(name);
  const checked = useDebounced(wanted, 350);
  const availability = useWorkspaceMailAvailability(checked, true);
  const settled = checked === wanted && availability.data?.name === wanted ? availability.data : null;

  const submit = async () => {
    try {
      const address = await claim.mutateAsync({ name: wanted, forwardToEmail: forwardTo.trim() || undefined });
      toast.success(`${address.email ?? address.name} is now your address`);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not claim this address'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="space-y-1.5">
        <Label htmlFor="workspace-mail-name">Address</Label>
        <div className="flex items-center gap-2">
          <Input
            id="workspace-mail-name"
            className="max-w-56"
            value={name}
            autoComplete="off"
            spellCheck={false}
            placeholder="yourbusiness"
            onChange={(event) => setName(event.target.value)}
            aria-describedby="workspace-mail-name-status"
          />
          <span className="text-muted-foreground">@{overview.domain}</span>
        </div>
        <p id="workspace-mail-name-status" role="status" className="min-h-5 text-xs">
          {wanted.length < 3 ? (
            <span className="text-muted-foreground">Use your business name: 3 to 30 letters or numbers.</span>
          ) : !settled ? (
            <span className="text-muted-foreground">Checking…</span>
          ) : settled.available ? (
            <span className="text-emerald-700 dark:text-emerald-400">
              {wanted}@{overview.domain} is available.
            </span>
          ) : (
            <span className="text-destructive">{settled.message}</span>
          )}
        </p>
      </div>

      <div className="space-y-1.5">
        <Label htmlFor="workspace-mail-forward">Replies go to</Label>
        <Input
          id="workspace-mail-forward"
          type="email"
          className="max-w-80"
          value={forwardTo}
          onChange={(event) => setForwardTo(event.target.value)}
        />
        <p className="text-xs text-muted-foreground">When a customer replies to a quote or invoice, the reply reaches this inbox.</p>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <Button size="sm" onClick={submit} disabled={!settled?.available || claim.isPending}>
          {claim.isPending ? 'Claiming…' : 'Claim this address'}
        </Button>
        <p className="text-xs text-muted-foreground">
          Choose carefully: the name can only be changed later by contacting support.
        </p>
      </div>
    </div>
  );
}

function CurrentAddress({ overview, address }: { overview: WorkspaceMailOverview; address: WorkspaceMailAddress }) {
  const update = useUpdateWorkspaceMail();
  const [displayName, setDisplayName] = useState(address.displayName);
  const [forwardTo, setForwardTo] = useState(address.forwardToEmail);
  useEffect(() => {
    setDisplayName(address.displayName);
    setForwardTo(address.forwardToEmail);
  }, [address.displayName, address.forwardToEmail]);

  const changed = displayName.trim() !== address.displayName || forwardTo.trim() !== address.forwardToEmail;
  const paused = address.status === 'SUSPENDED';
  const sending = address.useForSending && !paused && overview.planAllowed;

  const save = async (payload: Parameters<typeof update.mutateAsync>[0], done: string) => {
    try {
      await update.mutateAsync(payload);
      toast.success(done);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not save'));
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-base font-medium">{address.email ?? address.name}</span>
        {paused ? <Badge variant="destructive">Paused</Badge> : sending ? <Badge className="bg-emerald-600">Sending</Badge> : <Badge variant="secondary">Not in use</Badge>}
      </div>

      {paused ? (
        <p role="alert" className="text-amber-700 dark:text-amber-300">
          Sending from this address is paused{address.suspendedReason ? `: ${address.suspendedReason}` : '.'} Contact support, or use your own
          mail server below.
        </p>
      ) : null}
      {!overview.planAllowed ? (
        <p role="alert" className="text-amber-700 dark:text-amber-300">
          Your current plan does not include a Softdigit address, so mail is not sent from it. <Link className="underline" to="/upgrade">Upgrade</Link> to
          use it again, or connect your own mail server below.
        </p>
      ) : null}

      <div className="flex items-center justify-between gap-4 rounded-lg border px-4 py-3">
        <div>
          <Label htmlFor="workspace-mail-use">Send workspace mail from this address</Label>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Off: mail goes from your own mail server below, if you have connected one.
          </p>
        </div>
        <Switch
          id="workspace-mail-use"
          checked={address.useForSending}
          disabled={update.isPending}
          onCheckedChange={(next) =>
            save({ useForSending: next }, next ? 'Mail now goes from your Softdigit address' : 'Mail now goes from your own mail server')
          }
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="workspace-mail-display">Sender name</Label>
          <Input id="workspace-mail-display" value={displayName} onChange={(event) => setDisplayName(event.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="workspace-mail-forward">Replies go to</Label>
          <Input id="workspace-mail-forward" type="email" value={forwardTo} onChange={(event) => setForwardTo(event.target.value)} />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">
          Sent today: {overview.sentToday} of {overview.dailyCap} emails
        </p>
        <Button
          size="sm"
          variant="outline"
          disabled={!changed || !displayName.trim() || !forwardTo.trim() || update.isPending}
          onClick={() => save({ displayName: displayName.trim(), forwardToEmail: forwardTo.trim() }, 'Saved')}
        >
          Save
        </Button>
      </div>
    </div>
  );
}
