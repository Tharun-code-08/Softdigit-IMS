import { useState } from 'react';
import type { LocalBodies, LocalBody, ShopWithPlace } from '@/hooks/use-pay-setup';
import { GST_STATES } from '@/lib/gst-states';
import { formatDate, formatRupees, monthName } from '../../data/dates';
import { inOneLine } from '../../job/job-text';
import { Button, Card, CardTitle } from '../../ui/basics';
import { RowMenu } from '../../ui/dialogs';
import { DataTable, type Column } from '../../ui/table';
import { AddPlaceDialog, ConfirmPlaceDialog, RemovePlaceDialog, ShopPlaceDialog } from './PlaceDialogs';
import { bandTexts, PLACE_KINDS, WHOSE_AMOUNT } from './setup-text';

type Open = { what: 'add' } | { what: 'confirm' | 'remove'; place: LocalBody } | { what: 'shop'; shop: ShopWithPlace };
/** A place has a row for each half-year that was confirmed, and one without while there is none. */
type Row = { place: LocalBody; confirmed?: LocalBody['confirmed'][number]; isFirst: boolean };

const NOT_SET = <span className="text-hr-muted">Not set</span>;
const ACTIONS = { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44 };

/** Which shop is in which town or village, and what each of those takes. */
export function PlacesCard({ bodies, month, mayChange }: { bodies: LocalBodies; month: string; mayChange: boolean }) {
  const { places, shops, upTo } = bodies;
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);

  const shopColumns: Column<ShopWithPlace>[] = [
    { key: 'shop', header: 'Shop', cell: ({ name }) => name },
    { key: 'people', header: 'People', width: 90, cell: ({ people }) => people },
    { key: 'state', header: 'State', width: 150, cell: ({ state }) => GST_STATES.find(({ abbr }) => abbr === state)?.name ?? NOT_SET },
    { key: 'place', header: 'Town or village', width: 190, cell: ({ state, localBodyId }) => places.find(({ id }) => id === localBodyId)?.name ?? (state && state !== 'TN' ? '—' : NOT_SET) },
    ...(mayChange ? [{ ...ACTIONS, cell: (shop: ShopWithPlace) => <RowMenu name={shop.name} items={[{ label: 'Set the place', icon: 'edit', onSelect: () => setOpen({ what: 'shop', shop }) }]} /> }] : []),
  ];
  function checkedCell({ place, confirmed }: Row) {
    if (confirmed) return `${confirmed.document}, ${formatDate(confirmed.documentDate)}. Confirmed by ${confirmed.by}.`;
    if (!mayChange) return 'Not confirmed yet';
    return <Button look="secondary" size="small" aria-label={`Confirm the amounts of ${place.name}`} onClick={() => setOpen({ what: 'confirm', place })}>Confirm the amounts</Button>;
  }
  // Together at most 1,030 pixels, so that nothing is out of sight on a laptop.
  const placeColumns: Column<Row>[] = [
    {
      key: 'place', header: 'Town or village',
      cell: ({ place }) => <>{place.name}<span className="hr-foot block text-hr-muted">{PLACE_KINDS.find(({ value }) => value === place.kind)?.title}. Taken from the pay of {inOneLine(place.cutMonths.map(monthName))}.</span></>,
    },
    { key: 'from', header: 'From', width: 90, cell: ({ confirmed }) => (confirmed ? formatDate(confirmed.from) : '—') },
    ...bandTexts(upTo).map((text, band): Column<Row> => ({ key: text, header: text, width: 60, cell: ({ confirmed }) => (confirmed ? formatRupees(confirmed.amounts[band]) : '—') })),
    { key: 'checked', header: 'Checked against', width: 196, cell: checkedCell },
    ...(mayChange ? [{
      ...ACTIONS,
      cell: ({ place, isFirst }: Row) => isFirst && (
        <RowMenu
          name={place.name}
          items={[
            { label: 'Confirm the amounts', icon: 'check', onSelect: () => setOpen({ what: 'confirm', place }) },
            { label: 'Remove', icon: 'minus', danger: true, onSelect: () => setOpen({ what: 'remove', place }) },
          ]}
        />
      ),
    }] : []),
  ];
  const rows = places.flatMap((place): Row[] => (place.confirmed.length ? place.confirmed.map((confirmed, index) => ({ place, confirmed, isFirst: index === 0 })) : [{ place, isFirst: true }]));
  return (
    <>
      <Card>
        <CardTitle action={mayChange && <Button look="secondary" size="small" onClick={() => setOpen({ what: 'add' })}>Add a place</Button>}>Professional tax</CardTitle>
        <p className="hr-sub border-t border-hr-pressed px-4 py-3 text-hr-muted">
          {places.length ? `It goes to the town or village of the shop. The amounts are for a half-year. ${WHOSE_AMOUNT}` : 'Add the towns and villages of your shops first.'}
        </p>
      </Card>
      {shops.length > 0 && <DataTable caption="The place of each shop" columns={shopColumns} rows={shops} rowKey={({ id }) => id} />}
      {rows.length > 0 && <DataTable caption="Professional tax of each place" columns={placeColumns} rows={rows} rowKey={({ place, confirmed }) => `${place.id} ${confirmed?.from}`} />}
      {open?.what === 'add' && <AddPlaceDialog bodies={bodies} onClose={close} />}
      {open?.what === 'confirm' && <ConfirmPlaceDialog place={open.place} bodies={bodies} month={month} onClose={close} />}
      {open?.what === 'remove' && <RemovePlaceDialog place={open.place} bodies={bodies} onClose={close} />}
      {open?.what === 'shop' && <ShopPlaceDialog shop={open.shop} bodies={bodies} onClose={close} />}
    </>
  );
}
