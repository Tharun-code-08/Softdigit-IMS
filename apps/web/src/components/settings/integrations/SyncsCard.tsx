import { useEffect, useState } from 'react';
import { QueryErrorLine } from '@/components/shared/query-state';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { useConfirm } from '@/hooks/use-confirm';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { GOOGLE_SHEETS_DEFAULT_TAB, integrationKeys, integrationsApi, isInboundSync, SYNC_ENTITIES, takesSyncs, type Connection, type Sync, type SyncEntity, type ZohoTax } from '@/api/integrations';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, PlayCircle, Plus, RefreshCw, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatWhen } from './integration-format';
import { patchIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

type Draft = {
  name: string;
  connection: string;
  entity: SyncEntity | '';
  intervalMinutes: string;
  startFrom: 'now' | 'all';
  shopId: string;
  locationId: string;
  path: string;
  /** A Zoho Books invoice sync's tax map: "intra:18" or "inter:18" to a Zoho tax id. */
  taxes: Record<string, string>;
  /** A Zoho Books invoice sync's shops; none for every shop. */
  shopIds: string[];
  /** A Razorpay invoice sync: whether Razorpay texts or emails each link to the customer, and the days a link stays open (blank: until paid or cancelled). */
  notifySms: boolean;
  notifyEmail: boolean;
  expireDays: string;
  /** A Razorpay settlement sync's clearing bank account. */
  bankAccountId: string;
  /** A Google Sheets sync: the spreadsheet's address (or id), and its tab (blank: the default for the entity). */
  spreadsheet: string;
  sheet: string;
};
const EMPTY: Draft = {
  name: '',
  connection: '',
  entity: '',
  intervalMinutes: '15',
  startFrom: 'now',
  shopId: '',
  locationId: '',
  path: '',
  taxes: {},
  shopIds: [],
  notifySms: false,
  notifyEmail: false,
  expireDays: '',
  bankAccountId: '',
  spreadsheet: '',
  sheet: '',
};

/** A spreadsheet's address or id, as the API takes it. */
export const SPREADSHEET = /^(https:\/\/docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{20,100}([/?#].*)?|[A-Za-z0-9_-]{20,100})$/;

/**
 * Why a Zoho Books invoice sync's shops cannot all go to one organization, which keeps one GSTIN's
 * books: their GSTINs, when there is more than one. None chosen means every shop.
 */
export function zohoShopsProblem(shops: readonly { id: string; taxId?: string | null }[], chosen: readonly string[]): string | null {
  const selected = chosen.length ? shops.filter((s) => chosen.includes(s.id)) : shops;
  const gstins = [...new Set(selected.map((s) => s.taxId?.trim().toUpperCase() ?? '').filter(Boolean))].sort();
  if (gstins.length < 2) return null;
  return chosen.length
    ? `These shops are under more than one GSTIN (${gstins.join(', ')}); a Zoho Books organization keeps one GSTIN's books.`
    : `This company's shops are under more than one GSTIN (${gstins.join(', ')}): choose the shops of one.`;
}

/** GST's rates: those since September 2025 (5, 18, 40), and those before (12, 28), so older invoices map too. */
const GST_RATES = [0, 5, 12, 18, 28, 40];

/** The rates a tax map offers: GST's, and any other rate the organization has a GST tax for. */
export function taxRates(taxes: readonly ZohoTax[]): number[] {
  const own = taxes.filter((t) => t.type === 'tax_group' || t.specificType === 'igst').map((t) => t.percentage);
  return [...new Set([...GST_RATES, ...own])].sort((a, b) => a - b);
}

/**
 * A first tax map for the organization: within the state, the one tax group at each rate (its CGST and
 * SGST); to another state, the one IGST tax. A rate with none, or more than one, is left to pick.
 */
export function suggestTaxMap(taxes: readonly ZohoTax[]): Record<string, string> {
  const map: Record<string, string> = {};
  for (const rate of taxRates(taxes)) {
    const intra = taxes.filter((t) => t.percentage === rate && t.type === 'tax_group');
    const inter = taxes.filter((t) => t.percentage === rate && t.specificType === 'igst');
    if (intra.length === 1) map[`intra:${rate}`] = intra[0].taxId;
    if (inter.length === 1) map[`inter:${rate}`] = inter[0].taxId;
  }
  return map;
}

/** The body PUT /integrations/syncs/:name takes for the draft: options only where the entity takes them. */
export function syncBody(d: Draft, kind: Connection['kind']): Record<string, unknown> {
  const entity = d.entity || SYNC_ENTITIES[kind][0].value;
  if (kind === 'GOOGLE_SHEETS') {
    // The spreadsheet and tab it keeps; a stock sync's shop, or the shop new products are stocked in.
    return {
      connection: d.connection,
      entity,
      intervalMinutes: Number(d.intervalMinutes),
      startFrom: d.startFrom,
      options: { spreadsheet: d.spreadsheet.trim(), ...(d.sheet.trim() ? { sheet: d.sheet.trim() } : {}), ...(entity === 'invoice' ? {} : { shopId: d.shopId }) },
    };
  }
  return {
    connection: d.connection,
    entity,
    intervalMinutes: Number(d.intervalMinutes),
    startFrom: d.startFrom,
    ...(kind === 'REST' && d.path.trim() ? { path: d.path.trim() } : {}),
    // A Shopify stock sync names its location; a WooCommerce store keeps one count per product.
    ...(entity === 'stock' ? { options: kind === 'SHOPIFY' ? { shopId: d.shopId, locationId: d.locationId } : { shopId: d.shopId } } : {}),
    ...(entity === 'order' ? { options: { shopId: d.shopId } } : {}),
    // A Zoho Books invoice sync names the Zoho tax for each GST rate, and the shops it sends, if not every shop.
    ...(kind === 'ZOHO_BOOKS' && entity === 'invoice' ? { options: { taxes: d.taxes, ...(d.shopIds.length ? { shopIds: d.shopIds } : {}) } } : {}),
    // A settlement sync names the bank account that stands for the Razorpay balance.
    ...(entity === 'settlement' ? { options: { bankAccountId: d.bankAccountId } } : {}),
    // A Razorpay invoice sync: who Razorpay tells about each link, and how long a link stays open.
    ...(kind === 'RAZORPAY' && entity === 'invoice'
      ? { options: { notifySms: d.notifySms, notifyEmail: d.notifyEmail, ...(d.expireDays.trim() ? { expireDays: Number(d.expireDays) } : {}) } }
      : {}),
  };
}

const NOT_SET = 'not-set';

/** The tax map: for each GST rate, the Zoho tax within the state and the one to another state. */
function ZohoTaxMap({ taxes, value, onChange }: { taxes: readonly ZohoTax[]; value: Record<string, string>; onChange: (key: string, taxId: string | null) => void }) {
  // A CGST or SGST part does not go on a line alone: its group does.
  const options = taxes.filter((t) => t.specificType !== 'cgst' && t.specificType !== 'sgst');
  return (
    <div className="max-h-64 overflow-y-auto rounded-md border">
      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>GST rate</TableHead>
            <TableHead>Within the state</TableHead>
            <TableHead>To another state</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {taxRates(taxes).map((rate) => (
            <TableRow key={rate}>
              <TableCell className="font-medium">{rate}%</TableCell>
              {(['intra', 'inter'] as const).map((supply) => {
                const key = `${supply}:${rate}`;
                return (
                  <TableCell key={supply} className="py-1.5">
                    <Select value={value[key] ?? NOT_SET} onValueChange={(v) => onChange(key, v === NOT_SET ? null : v)}>
                      <SelectTrigger aria-label={`${rate}% ${supply === 'intra' ? 'within the state' : 'to another state'}`} className="h-8">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value={NOT_SET}>Not set</SelectItem>
                        {options.map((t) => (
                          <SelectItem key={t.taxId} value={t.taxId}>
                            {t.name} ({t.percentage}%)
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </TableCell>
                );
              })}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

function AddSyncDialog({ open, onOpenChange, connections }: { open: boolean; onOpenChange: (open: boolean) => void; connections: Connection[] }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const connection = connections.find((c) => c.name === draft.connection);
  const kind = connection?.kind ?? 'REST';
  const entities = SYNC_ENTITIES[kind];
  const entity = draft.entity || entities[0].value;
  const shops = useShops();
  const locations = useQuery({
    queryKey: integrationKeys.locations(draft.connection),
    queryFn: () => integrationsApi.locations(draft.connection),
    enabled: open && kind === 'SHOPIFY' && entity === 'stock' && Boolean(draft.connection),
    retry: false,
  });
  // Only for a settlement sync: other companies may not keep books at all.
  const bankAccounts = useQuery({
    queryKey: integrationKeys.bankAccounts,
    queryFn: integrationsApi.bankAccounts,
    enabled: open && kind === 'RAZORPAY' && (draft.entity || SYNC_ENTITIES[kind][0].value) === 'settlement',
    retry: false,
  });
  const zohoTaxes = useQuery({
    queryKey: integrationKeys.zohoTaxes(draft.connection),
    queryFn: () => integrationsApi.zohoTaxes(draft.connection),
    enabled: open && kind === 'ZOHO_BOOKS' && Boolean(draft.connection),
    retry: false,
    // Rate limited with the connection tests: read once a minute at most.
    staleTime: 60_000,
  });
  // Start the tax map from the organization's own taxes; a person checks it.
  useEffect(() => {
    const taxes = zohoTaxes.data;
    if (taxes) setDraft((d) => (Object.keys(d.taxes).length ? d : { ...d, taxes: suggestTaxMap(taxes) }));
  }, [zohoTaxes.data]);
  const setTax = (key: string, taxId: string | null) =>
    setDraft((d) => {
      const { [key]: _old, ...rest } = d.taxes;
      return { ...d, taxes: taxId ? { ...rest, [key]: taxId } : rest };
    });
  const create = useMutation({
    mutationFn: () => integrationsApi.createSync(draft.name.trim(), syncBody(draft, kind)),
    onSuccess: () => {
      toast.success(`Sync ${draft.name} created`);
      setDraft(EMPTY);
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: integrationKeys.syncs });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The sync could not be created')),
  });
  const sheets = kind === 'GOOGLE_SHEETS';
  const needsShop = entity === 'stock' || entity === 'order' || (sheets && entity === 'product');
  const spreadsheetValid = !sheets || SPREADSHEET.test(draft.spreadsheet.trim());
  const needsLocation = entity === 'stock' && kind === 'SHOPIFY';
  const needsTaxes = kind === 'ZOHO_BOOKS' && entity === 'invoice';
  const razorpayLinks = kind === 'RAZORPAY' && entity === 'invoice';
  const needsBankAccount = kind === 'RAZORPAY' && entity === 'settlement';
  const expireDaysValid = !draft.expireDays.trim() || (/^\d+$/.test(draft.expireDays.trim()) && Number(draft.expireDays) >= 1 && Number(draft.expireDays) <= 180);
  const shopsProblem = needsTaxes ? zohoShopsProblem(shops.data ?? [], draft.shopIds) : null;
  const toggleShop = (id: string) => setDraft((d) => ({ ...d, shopIds: d.shopIds.includes(id) ? d.shopIds.filter((x) => x !== id) : [...d.shopIds, id] }));
  const ready =
    draft.name.trim() &&
    connection &&
    Number(draft.intervalMinutes) >= 5 &&
    (!needsShop || draft.shopId) &&
    (!needsLocation || draft.locationId) &&
    (!needsTaxes || (Object.keys(draft.taxes).length > 0 && !shopsProblem)) &&
    (!needsBankAccount || draft.bankAccountId) &&
    spreadsheetValid &&
    expireDaysValid;
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={needsTaxes ? 'max-w-2xl' : 'max-w-lg'}>
        <DialogHeader>
          <DialogTitle>Add a sync</DialogTitle>
          <DialogDescription>Runs on a schedule; each change goes once, and every run is in the history below.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sync-name">Name</Label>
              <Input id="sync-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="shop-stock" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-connection">Connection</Label>
              <Select
                value={draft.connection}
                onValueChange={(name) =>
                  // A sheet starts with every record: an empty tab is no use.
                  set({ connection: name, entity: '', locationId: '', taxes: {}, startFrom: connections.find((c) => c.name === name)?.kind === 'GOOGLE_SHEETS' ? 'all' : 'now' })
                }
              >
                <SelectTrigger id="sync-connection">
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  {connections.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sync-entity">Sends</Label>
            <Select value={entity} onValueChange={(v) => set({ entity: v as SyncEntity, locationId: '' })}>
              <SelectTrigger id="sync-entity">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {entities.map((e) => (
                  <SelectItem key={e.value} value={e.value}>
                    {e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {needsShop && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-shop">{entity === 'stock' ? 'Stock of shop' : entity === 'product' ? 'New products stocked in shop' : 'Sales orders in shop'}</Label>
              <Select value={draft.shopId} onValueChange={(shopId) => set({ shopId })}>
                <SelectTrigger id="sync-shop">
                  <SelectValue placeholder="Choose a shop" />
                </SelectTrigger>
                <SelectContent>
                  {(shops.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.shopName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {sheets && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Spreadsheet</legend>
              <p className="text-xs text-muted-foreground">
                Share the spreadsheet with {connection?.auth?.clientEmail ?? "the connection's service account"} as an editor.{' '}
                {entity === 'product'
                  ? 'Row 1 names the columns: SKU, Name, Category, UOM, Purchase price, Selling price, and any of HSN, GST rate, Brand, Active. Each row\'s outcome is written in an Import status column. Stock is never changed.'
                  : entity === 'stock'
                    ? 'The tab is rewritten with a row per product whenever the shop\'s stock changes.'
                    : 'Each issued invoice gets a row, updated when it changes.'}{' '}
                A tab holding other data is never written over.
              </p>
              <div className="space-y-1.5">
                <Label htmlFor="sync-spreadsheet">Address or id</Label>
                <Input
                  id="sync-spreadsheet"
                  value={draft.spreadsheet}
                  onChange={(e) => set({ spreadsheet: e.target.value })}
                  placeholder="https://docs.google.com/spreadsheets/d/…"
                  aria-invalid={Boolean(draft.spreadsheet.trim()) && !spreadsheetValid}
                />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="sync-sheet">Tab</Label>
                <Input id="sync-sheet" value={draft.sheet} onChange={(e) => set({ sheet: e.target.value })} placeholder={GOOGLE_SHEETS_DEFAULT_TAB[entity] ?? ''} maxLength={100} />
              </div>
            </fieldset>
          )}
          {needsLocation && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-location">At Shopify location</Label>
              <Select value={draft.locationId} onValueChange={(locationId) => set({ locationId })}>
                <SelectTrigger id="sync-location">
                  <SelectValue placeholder={locations.isFetching ? 'Loading locations…' : locations.isError ? 'Could not load locations: test the connection' : 'Choose a location'} />
                </SelectTrigger>
                <SelectContent>
                  {(locations.data ?? []).map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {needsBankAccount && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-bank-account">Clearing bank account</Label>
              <Select value={draft.bankAccountId} onValueChange={(bankAccountId) => set({ bankAccountId })}>
                <SelectTrigger id="sync-bank-account" aria-describedby="sync-bank-account-hint">
                  <SelectValue
                    placeholder={bankAccounts.isFetching ? 'Loading bank accounts…' : bankAccounts.isError ? 'Bank accounts could not be loaded' : 'Choose the Razorpay account'}
                  />
                </SelectTrigger>
                <SelectContent>
                  {(bankAccounts.data ?? [])
                    .filter((a) => a.isActive)
                    .map((a) => (
                      <SelectItem key={a.id} value={a.id}>
                        {a.bankName} · {a.accountNumber}
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
              <p id="sync-bank-account-hint" className="text-xs text-muted-foreground">
                A bank account in Accounting that stands for the Razorpay balance. Payments come in to it, and settlements, fees and GST go out of it, to reconcile there.
              </p>
            </div>
          )}
          {razorpayLinks && (
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Payment links</legend>
              <p className="text-xs text-muted-foreground">
                Each unpaid invoice gets one Razorpay link for its balance. Razorpay sends it to the customer only by the ways chosen here, using the customer's phone or email.
              </p>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={draft.notifySms} onChange={(e) => set({ notifySms: e.target.checked })} />
                Text the link to the customer
              </label>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={draft.notifyEmail} onChange={(e) => set({ notifyEmail: e.target.checked })} />
                Email the link to the customer
              </label>
              <div className="space-y-1.5">
                <Label htmlFor="sync-expire-days">Link expires after (days)</Label>
                <Input
                  id="sync-expire-days"
                  inputMode="numeric"
                  value={draft.expireDays}
                  onChange={(e) => set({ expireDays: e.target.value })}
                  placeholder="Never"
                  aria-invalid={!expireDaysValid}
                  aria-describedby="sync-expire-days-hint"
                />
                <p id="sync-expire-days-hint" className={expireDaysValid ? 'text-xs text-muted-foreground' : 'text-xs text-destructive'}>
                  {expireDaysValid ? 'Blank keeps a link open until it is paid or cancelled.' : 'Enter a whole number of days from 1 to 180.'}
                </p>
              </div>
            </fieldset>
          )}
          {needsTaxes && (
            <fieldset className="space-y-1.5">
              <legend className="text-sm font-medium">Invoices of</legend>
              <p className="text-xs text-muted-foreground">The shops whose invoices go to this organization; none chosen sends every shop's. A Zoho Books organization keeps one GSTIN's books.</p>
              <div className="max-h-32 space-y-1 overflow-y-auto rounded-md border p-2">
                {(shops.data ?? []).map((s) => (
                  <label key={s.id} className="flex items-center gap-2 text-sm">
                    <input type="checkbox" checked={draft.shopIds.includes(s.id)} onChange={() => toggleShop(s.id)} />
                    <span>{s.shopName}</span>
                    <span className="text-xs text-muted-foreground">{s.taxId?.trim() || 'no GSTIN'}</span>
                  </label>
                ))}
              </div>
              {shopsProblem && <p className="text-sm text-destructive">{shopsProblem}</p>}
            </fieldset>
          )}
          {needsTaxes && (
            <div className="space-y-1.5">
              <Label>GST in Zoho Books</Label>
              <p className="text-xs text-muted-foreground">
                The Zoho tax each rate goes under, filled in from the organization's taxes: check it. An invoice with a rate left unset is not sent; a 0% line without one goes with no tax.
              </p>
              {zohoTaxes.isFetching && !zohoTaxes.data ? (
                <p className="text-sm text-muted-foreground">Loading the organization's taxes…</p>
              ) : zohoTaxes.isError ? (
                <p className="text-sm text-destructive">{getApiErrorMessage(zohoTaxes.error, "The organization's taxes could not be read: test the connection")}</p>
              ) : (
                <ZohoTaxMap taxes={zohoTaxes.data ?? []} value={draft.taxes} onChange={setTax} />
              )}
            </div>
          )}
          {kind === 'REST' && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-path">Path (optional)</Label>
              <Input id="sync-path" value={draft.path} onChange={(e) => set({ path: e.target.value })} placeholder="/invoices" />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sync-interval">Every (minutes)</Label>
              <Input id="sync-interval" type="number" min={5} max={1440} value={draft.intervalMinutes} onChange={(e) => set({ intervalMinutes: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-start">First run sends</Label>
              <Select value={draft.startFrom} onValueChange={(v) => set({ startFrom: v as Draft['startFrom'] })}>
                <SelectTrigger id="sync-start">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="now">Changes from now on</SelectItem>
                  <SelectItem value="all">Every record first</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !ready}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Add sync
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What a sync moves, as its connection's kind names it ("Products in" from a sheet, "Products out" to a store). */
const entityLabel = (s: Sync, kind?: Connection['kind']) =>
  ((kind ? SYNC_ENTITIES[kind] : undefined) ?? Object.values(SYNC_ENTITIES).flat()).find((e) => e.value === s.entity)?.label.split(',')[0] ?? s.entity;

/** The company's syncs: what each sends, its schedule, and its last run. */
export function SyncsCard({ canChange, connections }: { canChange: boolean; connections: Connection[] }) {
  const { confirm, confirmDialog } = useConfirm();
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const syncs = useQuery({ queryKey: integrationKeys.syncs, queryFn: integrationsApi.syncs });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: integrationKeys.syncs });
  const act = useOptimisticMutation({
    mutationFn: async ({ sync, action }: { sync: Sync; action: 'run' | 'enable' | 'disable' | 'reset' | 'delete' }) => {
      if (action === 'run') return integrationsApi.runSync(sync.name);
      if (action === 'reset') return integrationsApi.resetSync(sync.name, 'all');
      if (action === 'delete') return integrationsApi.deleteSync(sync.name);
      return integrationsApi.updateSync(sync.name, { enabled: action === 'enable' });
    },
    optimistic: ({ sync, action }) => {
      if (action === 'delete') return removeIn(integrationKeys.syncs, sync.id);
      return action === 'enable' || action === 'disable' ? patchIn(integrationKeys.syncs, sync.id, { enabled: action === 'enable' }) : [];
    },
    onSuccess: (_r, { sync, action }) => {
      const said = { run: 'runs within a minute', enable: 'is on', disable: 'is off', reset: 'sends every record on its next run', delete: 'deleted' }[action];
      toast.success(`${sync.name} ${said}`);
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The sync could not be changed')),
  });
  const rows = syncs.data ?? [];
  // A mail server takes no syncs: a workflow's email step uses it.
  const syncable = connections.filter((c) => takesSyncs(c.kind));
  const kindOf = (s: Sync) => connections.find((c) => c.name === s.connection)?.kind;
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <RefreshCw className="h-4 w-4" />
          Syncs
        </CardTitle>
        {canChange && (
          <Button size="sm" variant="outline" disabled={!syncable.length} onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            Add sync
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {confirmDialog}
        {syncs.isError ? (
          <QueryErrorLine error={syncs.error} what="syncs" onRetry={() => void syncs.refetch()} />
        ) : syncs.isLoading ? (
          <LoadingSkeleton rows={3} cols={4} />
        ) : rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No syncs yet. A sync sends changes to a connection on a schedule, or brings store orders in.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Sends</TableHead>
                <TableHead>On</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-muted-foreground">
                      {isInboundSync(s.entity, kindOf(s)) ? 'from' : 'to'} {s.connection}, every {s.intervalMinutes} min
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{entityLabel(s, kindOf(s))}</Badge>
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={s.enabled}
                      disabled={!canChange || act.isPending}
                      aria-label={`${s.enabled ? 'Turn off' : 'Turn on'} ${s.name}`}
                      onCheckedChange={(on) => act.mutate({ sync: s, action: on ? 'enable' : 'disable' })}
                    />
                  </TableCell>
                  <TableCell className="max-w-[18rem] text-sm">
                    {s.lastRunAt ? (
                      <span title={s.lastDetail ?? ''}>
                        {formatWhen(s.lastRunAt)} · {s.lastDetail}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not run yet</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {canChange && (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" disabled={!s.enabled || act.isPending} onClick={() => act.mutate({ sync: s, action: 'run' })}>
                          <PlayCircle className="h-4 w-4" />
                          Run now
                        </Button>
                        {!isInboundSync(s.entity, kindOf(s)) && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={act.isPending}
                            onClick={async () => {
                              const ok = await confirm({ title: `Resend every record on ${s.name}?`, description: 'The next run sends all records again, not just the changes.', confirmLabel: 'Resend all' });
                              if (ok) act.mutate({ sync: s, action: 'reset' });
                            }}
                          >
                            Resend all
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${s.name}`}
                          disabled={act.isPending}
                          onClick={async () => {
                            const ok = await confirm({ title: `Delete the sync ${s.name}?`, confirmLabel: 'Delete sync', variant: 'destructive' });
                            if (ok) act.mutate({ sync: s, action: 'delete' });
                          }}
                        >
                          <Trash2 className="h-4 w-4" aria-hidden="true" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <AddSyncDialog open={adding} onOpenChange={setAdding} connections={syncable} />
    </Card>
  );
}
