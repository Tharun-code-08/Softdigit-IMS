import { useState } from 'react';
import { humanizeEnum } from '@/lib/labels';
import { QueryErrorLine } from '@/components/shared/query-state';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { useConfirm } from '@/hooks/use-confirm';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CONNECTION_KIND_LABELS, GOOGLE_SHEETS_API_URL, integrationKeys, integrationsApi, RAZORPAY_API_URL, SMTP_PORTS, ZOHO_DATA_CENTRES, ZOHO_SCOPES, type Connection, type ConnectionKind } from '@/api/integrations';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Link2, Loader2, Plus, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatWhen, secretRef } from './integration-format';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

/** "Name: value" lines as a header map; values may refer to vault secrets as {{secret:NAME}}. */
export function parseHeaders(text: string): Record<string, string> {
  const headers: Record<string, string> = {};
  for (const line of text.split('\n')) {
    const at = line.indexOf(':');
    if (at <= 0) continue;
    const key = line.slice(0, at).trim();
    const value = line.slice(at + 1).trim();
    if (key && value) headers[key] = value;
  }
  return headers;
}

type Draft = {
  kind: ConnectionKind;
  name: string;
  baseUrl: string;
  testPath: string;
  headers: string;
  shopifyAuth: 'client_credentials' | 'token';
  clientId: string;
  /** The vault secret holding the client secret, the access token, or a WooCommerce consumer secret. */
  secret: string;
  /** The vault secret holding a WooCommerce consumer key. */
  keySecret: string;
  /** A Zoho Books organization: its data centre, its id, and the vault secret its refresh token is kept in. */
  zohoDc: string;
  organizationId: string;
  refreshSecret: string;
  /** A mail server: its host, its port (which says how it is secured), the mailbox's user name, and who its mail is from. */
  smtpHost: string;
  smtpPort: string;
  smtpUser: string;
  smtpFrom: string;
  /** A Razorpay account's key id (rzp_live_… or rzp_test_…); its secret is the vault secret in `secret`. */
  keyId: string;
  /** A Google Cloud service account's email; its key (or JSON key file) is the vault secret in `secret`. */
  clientEmail: string;
};

const EMPTY: Draft = {
  kind: 'SHOPIFY',
  name: '',
  baseUrl: '',
  testPath: '',
  headers: '',
  shopifyAuth: 'client_credentials',
  clientId: '',
  secret: '',
  keySecret: '',
  zohoDc: 'in',
  organizationId: '',
  refreshSecret: 'ZOHO_REFRESH_TOKEN',
  smtpHost: '',
  smtpPort: '587',
  smtpUser: '',
  smtpFrom: '',
  keyId: '',
  clientEmail: '',
};

const URL_PLACEHOLDER: Record<ConnectionKind, string> = {
  SHOPIFY: 'https://your-store.myshopify.com',
  WOOCOMMERCE: 'https://shop.example.com',
  REST: 'https://api.example.com/v1',
  ZOHO_BOOKS: '',
  SMTP: '',
  RAZORPAY: '',
  GOOGLE_SHEETS: '',
};

/** A service account's email as Google Cloud makes it (as the API checks it). */
const SERVICE_ACCOUNT_EMAIL = /^[a-z][a-z0-9-]{4,62}@[a-z0-9-]{4,62}\.iam\.gserviceaccount\.com$/i;

/** The body PUT /integrations/connections/:name takes for the draft. */
export function connectionBody(d: Draft): Record<string, unknown> {
  if (d.kind === 'REST') {
    return { kind: 'REST', baseUrl: d.baseUrl.trim(), ...(d.testPath.trim() ? { testPath: d.testPath.trim() } : {}), headers: parseHeaders(d.headers) };
  }
  if (d.kind === 'SMTP') {
    // The port says how the session is secured: 465 is TLS from the start, the others upgrade with STARTTLS.
    const secure = SMTP_PORTS.find((p) => p.value === d.smtpPort)?.secure ?? false;
    return {
      kind: 'SMTP',
      baseUrl: `${secure ? 'smtps' : 'smtp'}://${d.smtpHost.trim().toLowerCase()}:${d.smtpPort}`,
      ...(d.smtpFrom.trim() ? { headers: { From: d.smtpFrom.trim() } } : {}),
      auth: { type: 'smtp_login', username: d.smtpUser.trim(), password: secretRef(d.secret) },
    };
  }
  if (d.kind === 'ZOHO_BOOKS') {
    return {
      kind: 'ZOHO_BOOKS',
      baseUrl: `https://www.zohoapis.${d.zohoDc}/books/v3`,
      auth: { type: 'zoho_oauth', organizationId: d.organizationId.trim(), clientId: d.clientId.trim(), clientSecret: secretRef(d.secret), refreshToken: secretRef(d.refreshSecret) },
    };
  }
  if (d.kind === 'RAZORPAY') {
    return { kind: 'RAZORPAY', baseUrl: RAZORPAY_API_URL, auth: { type: 'razorpay_api_key', keyId: d.keyId.trim(), keySecret: secretRef(d.secret) } };
  }
  if (d.kind === 'GOOGLE_SHEETS') {
    return { kind: 'GOOGLE_SHEETS', baseUrl: GOOGLE_SHEETS_API_URL, auth: { type: 'google_service_account', clientEmail: d.clientEmail.trim(), privateKey: secretRef(d.secret) } };
  }
  if (d.kind === 'WOOCOMMERCE') {
    return {
      kind: 'WOOCOMMERCE',
      baseUrl: d.baseUrl.trim().replace(/\/+$/, ''),
      auth: { type: 'woocommerce_api_key', consumerKey: secretRef(d.keySecret), consumerSecret: secretRef(d.secret) },
    };
  }
  const base = { kind: 'SHOPIFY', baseUrl: d.baseUrl.trim().replace(/\/+$/, '') };
  return d.shopifyAuth === 'client_credentials'
    ? { ...base, auth: { type: 'shopify_client_credentials', clientId: d.clientId.trim(), clientSecret: secretRef(d.secret) } }
    : { ...base, headers: { 'X-Shopify-Access-Token': secretRef(d.secret) } };
}

function AddConnectionDialog({ open, onOpenChange, secrets }: { open: boolean; onOpenChange: (open: boolean) => void; secrets: string[] }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const create = useMutation({
    mutationFn: () => integrationsApi.createConnection(draft.name.trim(), connectionBody(draft)),
    onSuccess: () => {
      toast.success(`Connection ${draft.name} added. Test it to check it can be reached.`);
      setDraft(EMPTY);
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: integrationKeys.connections });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The connection could not be added')),
  });
  const shopify = draft.kind === 'SHOPIFY';
  const woocommerce = draft.kind === 'WOOCOMMERCE';
  const zoho = draft.kind === 'ZOHO_BOOKS';
  const smtp = draft.kind === 'SMTP';
  const razorpay = draft.kind === 'RAZORPAY';
  const sheets = draft.kind === 'GOOGLE_SHEETS';
  const secretSelect = (id: string, value: string, onChange: (name: string) => void) => (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger id={id}>
        <SelectValue placeholder={secrets.length ? 'Choose a secret' : 'Add the secret below first'} />
      </SelectTrigger>
      <SelectContent>
        {secrets.map((s) => (
          <SelectItem key={s} value={s}>
            {s}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
  const credentialsGiven = shopify
    ? Boolean(draft.secret)
    : woocommerce
      ? Boolean(draft.secret && draft.keySecret)
      : zoho
        ? Boolean(draft.secret && draft.clientId.trim() && /^\d+$/.test(draft.organizationId.trim()) && draft.refreshSecret.trim())
        : smtp
          ? Boolean(draft.secret && draft.smtpHost.trim() && draft.smtpUser.trim())
          : razorpay
            ? Boolean(draft.secret && /^rzp_(test|live)_[A-Za-z0-9]{6,40}$/.test(draft.keyId.trim()))
            : sheets
              ? Boolean(draft.secret && SERVICE_ACCOUNT_EMAIL.test(draft.clientEmail.trim()))
              : true;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a connection</DialogTitle>
          <DialogDescription>Credentials stay in the secret vault: the connection only names them.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="connection-kind">Connects to</Label>
              <Select value={draft.kind} onValueChange={(kind) => set({ kind: kind as ConnectionKind, baseUrl: '', secret: '', keySecret: '' })}>
                <SelectTrigger id="connection-kind">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="SHOPIFY">A Shopify store</SelectItem>
                  <SelectItem value="WOOCOMMERCE">A WooCommerce store</SelectItem>
                  <SelectItem value="ZOHO_BOOKS">A Zoho Books organization</SelectItem>
                  <SelectItem value="SMTP">A mail server (SMTP)</SelectItem>
                  <SelectItem value="RAZORPAY">A Razorpay account</SelectItem>
                  <SelectItem value="GOOGLE_SHEETS">Google Sheets (a service account)</SelectItem>
                  <SelectItem value="REST">Another system's API (webhooks)</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="connection-name">Name</Label>
              <Input id="connection-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder={shopify || woocommerce ? 'shop' : smtp ? 'mail' : razorpay ? 'razorpay' : sheets ? 'sheets' : 'erp'} />
            </div>
          </div>
          {smtp ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="smtp-host">Mail server</Label>
                <Input id="smtp-host" value={draft.smtpHost} onChange={(e) => set({ smtpHost: e.target.value })} placeholder="smtp.example.com" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="smtp-port">Port</Label>
                <Select value={draft.smtpPort} onValueChange={(smtpPort) => set({ smtpPort })}>
                  <SelectTrigger id="smtp-port">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {SMTP_PORTS.map((p) => (
                      <SelectItem key={p.value} value={p.value}>
                        {p.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : zoho ? (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="zoho-dc">Data centre</Label>
                <Select value={draft.zohoDc} onValueChange={(zohoDc) => set({ zohoDc })}>
                  <SelectTrigger id="zoho-dc">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {ZOHO_DATA_CENTRES.map((dc) => (
                      <SelectItem key={dc.value} value={dc.value}>
                        {dc.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zoho-org">Organization ID</Label>
                <Input id="zoho-org" inputMode="numeric" value={draft.organizationId} onChange={(e) => set({ organizationId: e.target.value })} placeholder="60012345" />
              </div>
            </div>
          ) : sheets ? (
            <div className="space-y-1.5">
              <Label htmlFor="sheets-email">Service account email</Label>
              <Input
                id="sheets-email"
                value={draft.clientEmail}
                onChange={(e) => set({ clientEmail: e.target.value })}
                placeholder="name@project.iam.gserviceaccount.com"
                autoComplete="off"
              />
            </div>
          ) : razorpay ? (
            <div className="space-y-1.5">
              <Label htmlFor="razorpay-key-id">Key id</Label>
              <Input id="razorpay-key-id" value={draft.keyId} onChange={(e) => set({ keyId: e.target.value })} placeholder="rzp_live_…" autoComplete="off" />
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="connection-url">{shopify || woocommerce ? 'Store address' : 'Base URL'}</Label>
              <Input id="connection-url" value={draft.baseUrl} onChange={(e) => set({ baseUrl: e.target.value })} placeholder={URL_PLACEHOLDER[draft.kind]} />
            </div>
          )}
          {smtp ? (
            <>
              <p className="text-xs text-muted-foreground">
                Store the mailbox's password as a vault secret. Most providers want an app password here, not the account's own. The connection is always encrypted, and its
                test signs in without sending anything.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-user">User name</Label>
                  <Input id="smtp-user" autoComplete="off" value={draft.smtpUser} onChange={(e) => set({ smtpUser: e.target.value })} placeholder="billing@example.com" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="smtp-secret">Password (a vault secret)</Label>
                  {secretSelect('smtp-secret', draft.secret, (secret) => set({ secret }))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="smtp-from">From (optional)</Label>
                <Input id="smtp-from" value={draft.smtpFrom} onChange={(e) => set({ smtpFrom: e.target.value })} placeholder="Acme Billing <billing@example.com>" />
                <p className="text-xs text-muted-foreground">Left empty, mail is from the user name, which must then be an address.</p>
              </div>
            </>
          ) : zoho ? (
            <>
              <p className="text-xs text-muted-foreground">
                Make a Self Client in Zoho's API console, store its client secret as a vault secret, then add the connection and give it a grant code (Grant, on its row).
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="zoho-client-id">Client ID</Label>
                  <Input id="zoho-client-id" value={draft.clientId} onChange={(e) => set({ clientId: e.target.value })} placeholder="1000.XXXXXXXX" />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="zoho-secret">Client secret (a vault secret)</Label>
                  {secretSelect('zoho-secret', draft.secret, (secret) => set({ secret }))}
                </div>
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="zoho-refresh">Keep the refresh token in the vault secret</Label>
                <Input id="zoho-refresh" value={draft.refreshSecret} onChange={(e) => set({ refreshSecret: e.target.value })} />
              </div>
            </>
          ) : razorpay ? (
            <>
              <p className="text-xs text-muted-foreground">
                Generate an API key in the Razorpay Dashboard → Account &amp; Settings → API Keys (test mode first), and store its key secret as a vault secret. The test reads
                one payment.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="razorpay-secret">Key secret (a vault secret)</Label>
                {secretSelect('razorpay-secret', draft.secret, (secret) => set({ secret }))}
              </div>
            </>
          ) : sheets ? (
            <>
              <p className="text-xs text-muted-foreground">
                In Google Cloud, enable the Google Sheets API, make a service account and a JSON key for it, and store the key file as a vault secret. Then share each
                spreadsheet with the service account's email as an editor. The test signs in as the account.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="sheets-secret">Key file (a vault secret)</Label>
                {secretSelect('sheets-secret', draft.secret, (secret) => set({ secret }))}
              </div>
            </>
          ) : woocommerce ? (
            <>
              <p className="text-xs text-muted-foreground">
                Make a REST API key with Read/Write access in WooCommerce → Settings → Advanced → REST API, and store its consumer key and consumer secret as two vault
                secrets.
              </p>
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <Label htmlFor="woo-key">Consumer key (a vault secret)</Label>
                  {secretSelect('woo-key', draft.keySecret, (keySecret) => set({ keySecret }))}
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="woo-secret">Consumer secret (a vault secret)</Label>
                  {secretSelect('woo-secret', draft.secret, (secret) => set({ secret }))}
                </div>
              </div>
            </>
          ) : shopify ? (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="shopify-auth">The store's app</Label>
                <Select value={draft.shopifyAuth} onValueChange={(v) => set({ shopifyAuth: v as Draft['shopifyAuth'] })}>
                  <SelectTrigger id="shopify-auth">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="client_credentials">A Dev Dashboard app (client ID and secret)</SelectItem>
                    <SelectItem value="token">A custom app made in the store's admin (access token)</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {draft.shopifyAuth === 'client_credentials' && (
                <div className="space-y-1.5">
                  <Label htmlFor="shopify-client-id">Client ID</Label>
                  <Input id="shopify-client-id" value={draft.clientId} onChange={(e) => set({ clientId: e.target.value })} />
                </div>
              )}
              <div className="space-y-1.5">
                <Label htmlFor="shopify-secret">{draft.shopifyAuth === 'client_credentials' ? 'Client secret' : 'Access token'} (a vault secret)</Label>
                {secretSelect('shopify-secret', draft.secret, (secret) => set({ secret }))}
              </div>
            </>
          ) : (
            <>
              <div className="space-y-1.5">
                <Label htmlFor="connection-test-path">Test path (optional)</Label>
                <Input id="connection-test-path" value={draft.testPath} onChange={(e) => set({ testPath: e.target.value })} placeholder="/health" />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="connection-headers">Headers, one per line</Label>
                <Textarea id="connection-headers" rows={3} value={draft.headers} onChange={(e) => set({ headers: e.target.value })} placeholder={'Authorization: Bearer {{secret:ERP_TOKEN}}'} />
                <p className="text-xs text-muted-foreground">Give credentials as {'{{secret:NAME}}'}, never their value.</p>
              </div>
            </>
          )}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !draft.name.trim() || (!zoho && !smtp && !razorpay && !sheets && !draft.baseUrl.trim()) || !credentialsGiven}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Add connection
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Gives a Zoho Books connection a Self Client's grant code, exchanged once for the refresh token the vault keeps. */
function ZohoGrantDialog({ connection, onOpenChange }: { connection: Connection | null; onOpenChange: (open: boolean) => void }) {
  const queryClient = useQueryClient();
  const [code, setCode] = useState('');
  const close = () => {
    setCode('');
    onOpenChange(false);
  };
  const grant = useMutation({
    mutationFn: () => integrationsApi.zohoGrant(connection!.name, code.trim()),
    onSuccess: (saved) => {
      toast.success(`Refresh token kept in ${saved.secret} (version ${saved.version}). Test the connection.`);
      close();
      void queryClient.invalidateQueries({ queryKey: integrationKeys.secrets });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The grant code could not be exchanged')),
  });
  return (
    <Dialog open={connection !== null} onOpenChange={(open) => (open ? undefined : close())}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Grant {connection?.name}</DialogTitle>
          <DialogDescription>
            In Zoho's API console, open the Self Client, Generate Code with the scopes below, and paste the code here within its few minutes. It works once.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="zoho-grant-scopes">Scopes (for the test and the invoice sync)</Label>
          <Input id="zoho-grant-scopes" readOnly value={ZOHO_SCOPES} onFocus={(e) => e.target.select()} className="font-mono text-xs" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="zoho-grant-code">Grant code</Label>
          <Input id="zoho-grant-code" autoComplete="off" value={code} onChange={(e) => setCode(e.target.value)} placeholder="1000.xxxxxxxx.xxxxxxxx" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={() => grant.mutate()} disabled={grant.isPending || code.trim().length < 10}>
            {grant.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Exchange
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The company's connections, with their last test and last run. */
export function ConnectionsCard({ canChange, secrets }: { canChange: boolean; secrets: string[] }) {
  const { confirm, confirmDialog } = useConfirm();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [granting, setGranting] = useState<Connection | null>(null);
  const connections = useQuery({ queryKey: integrationKeys.connections, queryFn: integrationsApi.connections });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: integrationKeys.connections });
  const test = useMutation({
    mutationFn: (c: Connection) => integrationsApi.testConnection(c.name),
    onSuccess: (result, c) => {
      if (result.ok) toast.success(`${c.name}: ${result.detail}`);
      else toast.error(`${c.name}: ${result.detail}`);
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The test could not run')),
  });
  const remove = useOptimisticMutation({
    mutationFn: (c: Connection) => integrationsApi.deleteConnection(c.name),
    optimistic: (c) => removeIn(integrationKeys.connections, c.id),
    onSuccess: (_r, c) => {
      toast.success(`Connection ${c.name} deleted`);
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The connection could not be deleted')),
  });
  const rows = connections.data ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <Link2 className="h-4 w-4" />
          Connections
        </CardTitle>
        {canChange && (
          <Button size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            Add connection
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {confirmDialog}
        {connections.isError ? (
          <QueryErrorLine error={connections.error} what="connections" onRetry={() => void connections.refetch()} />
        ) : connections.isLoading ? (
          <LoadingSkeleton rows={3} cols={4} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No connections yet. Add your Shopify or WooCommerce store, your Zoho Books organization, your mail server, or another system's API.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Address</TableHead>
                <TableHead>Last test</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((c) => (
                <TableRow key={c.id}>
                  <TableCell>
                    <div className="font-medium">{c.name}</div>
                    <Badge variant="outline">{CONNECTION_KIND_LABELS[c.kind] ?? c.kind}</Badge>
                  </TableCell>
                  <TableCell className="max-w-[16rem] truncate text-sm">{c.baseUrl}</TableCell>
                  <TableCell className="max-w-[18rem] text-sm">
                    {c.lastTestedAt ? (
                      <span className={c.lastTestOk ? 'text-emerald-700 dark:text-emerald-400' : 'text-destructive'} title={c.lastTestDetail ?? ''}>
                        {c.lastTestOk ? 'OK' : 'Failed'} · {formatWhen(c.lastTestedAt)}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not tested</span>
                    )}
                  </TableCell>
                  <TableCell className="text-sm">{c.lastRun ? `${humanizeEnum(c.lastRun.status)} · ${formatWhen(c.lastRun.at)}` : <span className="text-muted-foreground">Never</span>}</TableCell>
                  <TableCell className="text-right">
                    <div className="flex justify-end gap-1.5">
                      {canChange && c.kind === 'ZOHO_BOOKS' && (
                        <Button size="sm" variant="outline" onClick={() => setGranting(c)}>
                          Grant
                        </Button>
                      )}
                      <Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate(c)}>
                        Test
                      </Button>
                      {canChange && (
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${c.name}`}
                          disabled={remove.isPending}
                          onClick={async () => {
                            const ok = await confirm({ title: `Delete the connection ${c.name}?`, description: 'Syncs that use it stop running.', confirmLabel: 'Delete connection', variant: 'destructive' });
                            if (ok) remove.mutate(c);
                          }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <AddConnectionDialog open={adding} onOpenChange={setAdding} secrets={secrets} />
      <ZohoGrantDialog connection={granting} onOpenChange={(open) => !open && setGranting(null)} />
    </Card>
  );
}
