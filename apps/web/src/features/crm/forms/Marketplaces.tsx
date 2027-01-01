import { type FormEvent, useId, useState } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { outsideAddress } from '../hooks';
import type { Marketplace, MarketplaceConnection, Marketplaces as Data } from '../types';
import { whenText } from '../when';
import { type MarketplaceKeys, useConnectMarketplace, useMarketplaceAddress, useMarketplaceKeys, useMarketplaces, usePauseMarketplace, useRemoveMarketplace } from './hooks';
import { Copy } from './Share';

/** What the shop does on the side of the marketplace. */
const ADDRESS_STEPS: Record<string, string[]> = {
  indiamart: ['Sign in at seller.indiamart.com and open Lead Manager.', 'Open the menu with three dots, then Import/Export Leads, then Push API.', 'Choose "Other", enter SoftDigit as the name, and paste the address from here.', 'Enter the code that IndiaMART sends to your mobile number.'],
  justdial: ['Send the address from here to your contact at JustDial.', 'Ask them to send every new enquiry to it, and to send one to try.', 'Look here whether it arrived. If we cannot read it, this page says so.'],
};
const KEY_STEPS: Record<string, string> = {
  indiamart: 'In Lead Manager, open the menu with three dots, then Import/Export Leads, then Pull API, and press Generate Key. Making a new key ends the one before.',
  tradeindia: 'At TradeIndia, open My Profile, then Inquiries & Contacts, then My Inquiry API. All three stand there.',
};

const failed = (what: string) => (error: unknown) => toast.error(getApiErrorMessage(error, what));

/** The shop's own accounts at IndiaMART, TradeIndia and JustDial: each enquiry there becomes a lead here. */
export function Marketplaces() {
  const data = useMarketplaces();
  return (
    <section aria-labelledby="marketplaces" className="mt-6 space-y-3">
      <h2 id="marketplaces" className="font-semibold">Leads from marketplaces</h2>
      <p className="text-sm text-muted-foreground">Connect your own seller account. Each enquiry becomes a lead, and goes to your people by your rules.</p>
      <QueryState query={data} what="marketplaces" rows={2} cols={2}>
        {(all) => <Connections data={all} />}
      </QueryState>
    </section>
  );
}

function Connections({ data }: { data: Data }) {
  const [adding, setAdding] = useState(false);
  /** An address that was just made. It is shown until the page is left, and never again. */
  const [made, setMade] = useState<{ id: string; path: string } | null>(null);
  return (
    <>
      {data.connections.length ? (
        <ul className="space-y-3">
          {data.connections.map((one) => {
            const marketplace = data.marketplaces.find((other) => other.key === one.marketplace);
            return marketplace ? <Row key={one.id} connection={one} marketplace={marketplace} base={data.base} path={made?.id === one.id ? made.path : null} onAddress={(path) => setMade({ id: one.id, path })} /> : null;
          })}
        </ul>
      ) : null}
      {adding ? <Connect data={data} onClose={() => setAdding(false)} onDone={({ id, path }) => { setAdding(false); if (path) setMade({ id, path }); }} /> : <Button type="button" variant="outline" onClick={() => setAdding(true)}>Connect a marketplace</Button>}
    </>
  );
}

function Connect({ data, onClose, onDone }: { data: Data; onClose: () => void; onDone: (made: { id: string; path: string | null }) => void }) {
  const { shops, homeShopId } = useCrmAccess();
  const connect = useConnectMarketplace();
  const [key, setKey] = useState('');
  const [shopId, setShopId] = useState(homeShopId ?? '');
  const [keys, setKeys] = useState<MarketplaceKeys>({});
  const marketplace = data.marketplaces.find((one) => one.key === key);
  // One that sends by itself is connected without a key; a key can be added later.
  const asked = marketplace && !marketplace.sends ? marketplace.keys : [];
  const ready = Boolean(marketplace && shopId) && asked.every(({ name }) => keys[name]?.trim());
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (!marketplace || !ready) return;
    connect.mutate({ marketplace: key, shopId, ...(asked.length ? { keys } : {}) }, { onSuccess: (made) => { toast.success(`${marketplace.name} is connected`); onDone(made); }, onError: failed('Could not connect') });
  };
  return (
    <form onSubmit={save} className="space-y-3 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="grid gap-3 md:grid-cols-2">
        <ChoiceSelect aria-label="Marketplace" value={key} onValueChange={(next) => { setKey(next); setKeys({}); }} emptyLabel="Choose a marketplace" options={data.marketplaces.map((one) => ({ value: one.key, label: one.name }))} />
        {shops.length > 1 ? <ChoiceSelect aria-label="Shop that gets the leads" value={shopId} onValueChange={setShopId} options={shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
      </div>
      {asked.length ? <p className="text-muted-foreground">{KEY_STEPS[key]}</p> : null}
      <KeyFields fields={asked} value={keys} onChange={setKeys} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={!ready} loading={connect.isPending}>Connect</Button>
        <Button type="button" variant="ghost" onClick={onClose}>Cancel</Button>
      </div>
    </form>
  );
}

function KeyFields({ fields, value, onChange }: { fields: Marketplace['keys']; value: MarketplaceKeys; onChange: (keys: MarketplaceKeys) => void }) {
  const id = useId();
  return (
    <>
      {fields.map(({ name, label }) => (
        <div key={name} className="space-y-1.5">
          <Label htmlFor={`${id}-${name}`}>{label}</Label>
          <Input id={`${id}-${name}`} value={value[name] ?? ''} maxLength={200} autoComplete="off" spellCheck={false} onChange={(event) => onChange({ ...value, [name]: event.target.value })} />
        </div>
      ))}
    </>
  );
}

const counted = (one: MarketplaceConnection) => [`${one.received} received`, one.waiting ? `${one.waiting} waiting` : '', one.failed ? `${one.failed} could not be made into a lead` : ''].filter(Boolean).join(', ');

function Row({ connection, marketplace, base, path, onAddress }: { connection: MarketplaceConnection; marketplace: Marketplace; base: string | null; path: string | null; onAddress: (path: string) => void }) {
  const { shops } = useCrmAccess();
  const pause = usePauseMarketplace();
  const remove = useRemoveMarketplace();
  const { confirm, confirmDialog } = useConfirm();
  const { id, active, lastLead } = connection;
  const { name } = marketplace;
  const shop = shops.find((one) => one.id === connection.shopId)?.name;
  const label = shops.length > 1 && shop ? `${name}, ${shop}` : name;
  const disconnect = async () => {
    if (!(await confirm({ title: `Disconnect ${label}?`, description: 'The address and the keys stop working. Leads you have stay.', confirmLabel: 'Disconnect', variant: 'destructive' }))) return;
    remove.mutate(id, { onError: failed('Could not disconnect') });
  };
  return (
    <li className="space-y-2 rounded-xl border border-border bg-card p-4 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="font-semibold">{name}</h3>
        <Badge variant={!active ? 'outline' : connection.stopped ? 'warning' : 'success'}>{!active ? 'Paused' : connection.stopped ? 'Needs a new key' : 'Connected'}</Badge>
        <span className="text-muted-foreground">{[shop, counted(connection)].filter(Boolean).join(' · ')}</span>
        <span className="ml-auto flex">
          <Button type="button" size="sm" variant="ghost" aria-label={`${active ? 'Pause' : 'Go on with'} ${label}`} loading={pause.isPending} onClick={() => pause.mutate({ id, active: !active }, { onError: failed('Could not save') })}>{active ? 'Pause' : 'Go on'}</Button>
          <Button type="button" size="sm" variant="ghost" aria-label={`Disconnect ${label}`} loading={remove.isPending} onClick={() => void disconnect()}>Disconnect</Button>
        </span>
      </div>
      <p className="text-muted-foreground">{lastLead ? `Last enquiry: ${whenText(lastLead.at)}${lastLead.product ? `, ${lastLead.product}` : ''}` : 'No enquiry has come in yet.'}</p>
      {!active ? <p>{marketplace.sends ? `While it is paused, ${name} is asked to send again later. It may give up after two days.` : 'What comes in meanwhile is fetched when you go on, up to 7 days back.'}</p> : null}
      {connection.problem ? <p className="text-destructive">{connection.problem}</p> : null}
      {marketplace.sends ? <Address connection={connection} marketplace={marketplace} label={label} base={base} path={path} onAddress={onAddress} /> : null}
      {marketplace.keys.length ? <Keys connection={connection} marketplace={marketplace} label={label} /> : null}
      {confirmDialog}
    </li>
  );
}

function Address({ connection, marketplace, label, base, path, onAddress }: { connection: MarketplaceConnection; marketplace: Marketplace; label: string; base: string | null; path: string | null; onAddress: (path: string) => void }) {
  const make = useMarketplaceAddress();
  const { confirm, confirmDialog } = useConfirm();
  const ask = async () => {
    if (!(await confirm({ title: 'Make a new address?', description: `The old one stops working at once. Enter the new one at ${marketplace.name}.`, confirmLabel: 'Make a new one', variant: 'destructive' }))) return;
    make.mutate(connection.id, { onSuccess: (made) => onAddress(made.path), onError: failed('Could not make the address') });
  };
  return (
    <div className="space-y-2">
      {path ? (
        <>
          <Copy label={`Address for ${label}`} value={outsideAddress(base, path)} />
          <p className="text-xs text-muted-foreground">Copy it now. It is not shown again.</p>
          <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">{(ADDRESS_STEPS[marketplace.key] ?? [`Enter this address at ${marketplace.name}.`]).map((step) => <li key={step}>{step}</li>)}</ol>
        </>
      ) : (
        <Button type="button" size="sm" variant="outline" aria-label={`Make a new address for ${label}`} loading={make.isPending} onClick={() => void ask()}>Make a new address</Button>
      )}
      {confirmDialog}
    </div>
  );
}

/** Keys are typed in and never shown. Where enquiries are sent to us, fetching is a second way. */
function Keys({ connection, marketplace, label }: { connection: MarketplaceConnection; marketplace: Marketplace; label: string }) {
  const write = useMarketplaceKeys();
  const [open, setOpen] = useState(false);
  const [keys, setKeys] = useState<MarketplaceKeys>({});
  const close = () => { setOpen(false); setKeys({}); };
  const { id, keysSet } = connection;
  const save = (event: FormEvent) => {
    event.preventDefault();
    write.mutate({ id, keys }, { onSuccess: () => { toast.success('Saved. We try it within a few minutes.'); close(); }, onError: failed('Could not save the key') });
  };
  if (!open) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{keysSet ? (connection.stopped ? 'Fetching has stopped.' : 'Enquiries are fetched every 10 minutes.') : `We can also fetch your enquiries from ${marketplace.name}, in case one is not sent.`}</span>
        <Button type="button" size="sm" variant="outline" aria-label={`${keysSet ? 'Enter a new key' : 'Enter a key'} for ${label}`} onClick={() => setOpen(true)}>{keysSet ? 'Enter a new key' : 'Enter a key'}</Button>
        {keysSet && marketplace.sends ? <Button type="button" size="sm" variant="ghost" aria-label={`Stop fetching from ${label}`} loading={write.isPending} onClick={() => write.mutate({ id, keys: null }, { onError: failed('Could not save') })}>Stop fetching</Button> : null}
      </div>
    );
  }
  return (
    <form onSubmit={save} className="space-y-3">
      <p className="text-muted-foreground">{KEY_STEPS[marketplace.key]}</p>
      <KeyFields fields={marketplace.keys} value={keys} onChange={setKeys} />
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="sm" disabled={!marketplace.keys.every(({ name }) => keys[name]?.trim())} loading={write.isPending}>Save</Button>
        <Button type="button" size="sm" variant="ghost" onClick={close}>Cancel</Button>
      </div>
    </form>
  );
}
