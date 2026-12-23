import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import type { Shop, ShopRule } from '../data/types';
import { Button, Note } from '../ui/basics';
import { CancelButton, Drawer, RowMenu } from '../ui/dialogs';
import { ChoiceCards, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { RosterTabs } from './shared';

const RULE: Record<ShopRule, string> = { flag: 'Allow and flag', refuse: 'Refuse' };

export function ShopRulesPage() {
  const shops = useHr('shops');
  const [edit, setEdit] = useParam('edit');
  const columns: Column<Shop>[] = [
    { key: 'name', header: 'Shop', sortBy: (row) => row.name, cell: (row) => row.name },
    { key: 'location', header: 'Location', width: 190, cell: (row) => <span className="text-hr-muted">{row.latitude}, {row.longitude}</span> },
    { key: 'radius', header: 'Radius', width: 90, cell: (row) => `${row.radius} m` },
    { key: 'outside', header: 'Outside the shop', width: 170, cell: (row) => RULE[row.outside] },
    { key: 'none', header: 'No location', width: 170, cell: (row) => RULE[row.noLocation] },
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row) => <RowMenu name={row.name} items={[{ label: 'Edit the rules', icon: 'edit', onSelect: () => setEdit(row.id) }]} /> },
  ];
  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Shifts and roster', to: '/hr/roster' }, { label: 'Shops and check-in rules' }]}
        title="Shops and check-in rules"
        subtitle="Where a check-in counts as “at the shop”, and what the server does when it is not."
      />
      <RosterTabs />
      <Loaded query={shops}>
        {(rows) => {
          const shop = rows.find((row) => row.id === edit);
          return (
            <>
              <DataTable caption="Shops and check-in rules" columns={columns} rows={rows} rowKey={(row) => row.id} onOpen={(row) => setEdit(row.id)} />
              {shop && <ShopDrawer key={shop.id} shop={shop} onClose={() => setEdit(null)} />}
            </>
          );
        }}
      </Loaded>
      <Note icon="info">The shop record on the website has an address today, but no coordinates or radius. These two fields are new.</Note>
    </>
  );
}

function ShopDrawer({ shop, onClose }: { shop: Shop; onClose: () => void }) {
  const save = useHrSave('saveShopRules', { done: 'Rules saved' });
  const [form, setForm] = useState({ ...shop, radius: String(shop.radius) });
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };
  return (
    <Drawer
      title={shop.name}
      subtitle="Check-in rules"
      busy={save.busy}
      onClose={onClose}
      onSubmit={() => save.mutate({ ...form, radius: Number(form.radius) }, { onSuccess: onClose })}
      footer={<><CancelButton busy={save.busy} onClick={onClose} /><Button type="submit" busy={save.busy && 'Saving'} disabled={save.blocked}>Save rules</Button></>}
    >
      <h3 className="hr-headline">Where the shop is</h3>
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Latitude" inputMode="decimal" value={form.latitude} onChange={(latitude) => set({ latitude })} error={save.fieldError('latitude')} />
        <TextField label="Longitude" inputMode="decimal" value={form.longitude} onChange={(longitude) => set({ longitude })} error={save.fieldError('longitude')} />
      </div>
      <TextField label="Radius" inputMode="numeric" value={form.radius} onChange={(radius) => set({ radius })} helper="Metres. Phone location can be off by 10 to 30 m, so a small radius flags honest staff." error={save.fieldError('radius')} />
      <ChoiceCards
        legend="When someone checks in outside the radius"
        value={form.outside}
        onChange={(outside) => set({ outside })}
        choices={[
          { value: 'flag', title: 'Allow and flag', body: 'The check-in counts. The manager sees an “outside the shop” flag.' },
          { value: 'refuse', title: 'Refuse', body: 'The check-in is not accepted. The person is told to try again at the shop.' },
        ]}
      />
      <ChoiceCards
        legend="When the phone cannot read a location"
        value={form.noLocation}
        onChange={(noLocation) => set({ noLocation })}
        choices={[
          { value: 'flag', title: 'Allow and flag', body: 'The check-in counts, with the reason: location denied, switched off, or timed out.' },
          { value: 'refuse', title: 'Refuse', body: 'The check-in is not accepted.' },
        ]}
      />
    </Drawer>
  );
}
