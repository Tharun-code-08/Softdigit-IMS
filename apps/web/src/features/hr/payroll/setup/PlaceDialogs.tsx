import { useRef, useState } from 'react';
import { useAddPlace, useConfirmPlace, useRemovePlace, useSetShopPlace, type LocalBodies, type LocalBody, type PlaceKind, type ShopWithPlace } from '@/hooks/use-pay-setup';
import { GST_STATES } from '@/lib/gst-states';
import { formatDate } from '../../data/dates';
import { FIRST_EMPLOYEE_YEAR, unfinishedInputs, yearProblem } from '../../employees/typed-inputs';
import { Banner } from '../../ui/basics';
import { ChoiceCards, SelectField, TextField } from '../../ui/fields';
import { amountBox, amountProblems, bandTexts, PLACE_KINDS, WHOSE_AMOUNT } from './setup-text';
import { SetupWindow, useSetupForm } from './setup-window';

type Props = { bodies: LocalBodies; onClose: () => void };

export function AddPlaceDialog({ bodies, onClose }: Props) {
  const form = useSetupForm(useAddPlace(), onClose);
  const [version] = useState(bodies.version);
  const [kinds] = useState(() => PLACE_KINDS.filter(({ value }) => value !== 'CHENNAI' || !bodies.places.some(({ kind }) => kind === 'CHENNAI')));
  const [kind, setKind] = useState<PlaceKind>('TOWN');
  const [name, setName] = useState('');
  // The server gives Chennai its name.
  const hasName = kind !== 'CHENNAI';
  const submit = () => form.submit(
    { kind, name: hasName ? name.trim() : '', version },
    { done: 'Place added', fields: hasName ? ['name'] : [], wrong: hasName && !name.trim() ? { name: 'Enter the name.' } : {} },
  );
  return (
    <SetupWindow title="Add a town or village" form={form} save="Add" saving="Adding" onClose={onClose} onSubmit={() => void submit()}>
      <ChoiceCards legend="What it is" quietLegend value={kind} onChange={setKind} choices={kinds} />
      {hasName && <TextField label="Name" autoComplete="off" maxLength={100} value={name} onChange={setName} error={form.problem.fields.name} />}
    </SetupWindow>
  );
}

export function RemovePlaceDialog({ place, bodies, onClose }: Props & { place: LocalBody }) {
  const form = useSetupForm(useRemovePlace(), onClose);
  const [version] = useState(bodies.version);
  return (
    <SetupWindow title={`Remove ${place.name}?`} form={form} save="Remove" saving="Removing" danger onClose={onClose} onSubmit={() => void form.submit({ id: place.id, version }, { done: 'Place removed' })}>
      <p className="hr-body">Its confirmed amounts go with it. They stay in the change history.</p>
    </SetupWindow>
  );
}

const STATES = GST_STATES.filter(({ legacy }) => !legacy).map(({ abbr, name }) => ({ value: abbr, label: name })).sort((a, b) => a.label.localeCompare(b.label));
const TAMIL_NADU = 'TN';

export function ShopPlaceDialog({ shop, bodies: { places, version: now }, onClose }: Props & { shop: ShopWithPlace }) {
  const form = useSetupForm(useSetShopPlace(), onClose);
  const [version] = useState(now);
  const [state, setState] = useState(shop.state ?? TAMIL_NADU);
  const [localBodyId, setLocalBodyId] = useState(shop.localBodyId ?? '');
  const isInside = state === TAMIL_NADU;
  const needsPlaces = isInside && places.length === 0;
  const submit = () => form.submit(
    { shopId: shop.id, state, localBodyId: isInside ? localBodyId : null, version },
    { done: 'Place of the shop saved', fields: isInside ? ['state', 'localBodyId'] : ['state'], wrong: isInside && !localBodyId ? { localBodyId: 'Choose the town or village of the shop.' } : {} },
  );
  return (
    <SetupWindow title={`Where ${shop.name} is`} form={form} isReady={!needsPlaces} onClose={onClose} onSubmit={() => void submit()}>
      <SelectField label="State" value={state} onChange={setState} options={STATES} error={form.problem.fields.state} />
      {isInside && !needsPlaces && <SelectField label="Town or village" placeholder="Choose a place" value={localBodyId} onChange={setLocalBodyId} options={places.map(({ id, name }) => ({ value: id, label: name }))} error={form.problem.fields.localBodyId} />}
      {needsPlaces && <Banner tone="neutral" title="Add the towns and villages of your shops first." />}
      {!isInside && <Banner tone="warning" title="The new payroll knows only the rules of Tamil Nadu" message="It cannot start while somebody works in a shop outside." />}
    </SetupWindow>
  );
}

/** The amounts of a place from a half-year on, compared with a document of the place. */
export function ConfirmPlaceDialog({ place, bodies: { version: now, upTo, halfYears }, month, onClose }: Props & { place: LocalBody; month: string }) {
  const form = useSetupForm(useConfirmPlace(), onClose);
  const [version] = useState(now);
  const [from, setFrom] = useState(() => halfYears.find((day) => day <= `${month}-01`) ?? halfYears[0]);
  /** Null until somebody types: the boxes then show what is suggested for the half-year. */
  const [typed, setTyped] = useState<string[] | null>(null);
  const [document, setDocument] = useState('');
  const [documentDate, setDocumentDate] = useState('');
  const boxes = useRef<HTMLDivElement>(null);

  const bands = bandTexts(upTo);
  const last = place.confirmed.find((confirmed) => confirmed.from <= from);
  const suggested = last?.amounts ?? place.startAmounts;
  const amounts = typed ?? bands.map((_, band) => String(suggested?.[band] ?? ''));
  const { fields } = form.problem;

  function choose(halfYear: string) {
    setFrom(halfYear);
    // The amounts and the sentence about them belong to one half-year.
    setTyped(null);
  }
  function submit() {
    const dateProblem = documentDate ? yearProblem(documentDate, FIRST_EMPLOYEE_YEAR) : 'Choose the date.';
    const wrong = {
      ...amountProblems(amounts),
      ...(!document.trim() && { document: 'Say what you compared the amounts with.' }),
      ...(dateProblem && { documentDate: dateProblem }),
      ...unfinishedInputs(boxes.current),
    };
    return form.submit({ id: place.id, from, amounts: amounts.map(Number), document: document.trim(), documentDate, version }, { done: 'Amounts confirmed', fields: ['from', 'amounts', 'document', 'documentDate'], wrong });
  }
  return (
    <SetupWindow title={`Professional tax of ${place.name}`} subtitle={`The amounts are for a half-year. ${WHOSE_AMOUNT}`} form={form} save="Confirm" saving="Confirming" onClose={onClose} onSubmit={() => void submit()}>
      <SelectField label="From" helper="The amounts hold until you confirm others." value={from} onChange={choose} options={halfYears.map((day) => ({ value: day, label: formatDate(day) }))} error={fields.from} />
      <p className="hr-body">{sourceText(last?.from, place.startAmounts !== null)}</p>
      <div ref={boxes} className="flex flex-col gap-4">
        <div className="grid gap-4 sm:grid-cols-2">
          {bands.map((text, band) => (
            <TextField
              key={text}
              label={text}
              name={amountBox(band)}
              type="number"
              min="0"
              step="1"
              value={amounts[band]}
              onChange={(amount) => setTyped(amounts.map((one, index) => (index === band ? amount : one)))}
              // The last one is the highest, so what is still wrong with the amounts is wrong there.
              error={fields[amountBox(band)] ?? (band === bands.length - 1 ? fields.amounts : undefined)}
            />
          ))}
        </div>
        <TextField label="Checked against" helper="Such as a notice of the council, or your last receipt." maxLength={200} value={document} onChange={setDocument} error={fields.document} />
        <TextField label="Date of that document" name="documentDate" type="date" value={documentDate} onChange={setDocumentDate} error={fields.documentDate} />
      </div>
    </SetupWindow>
  );
}

/** Where the suggested amounts come from. */
function sourceText(confirmedFrom: string | undefined, hasStartAmounts: boolean): string {
  if (confirmedFrom) return `These amounts were confirmed from ${formatDate(confirmedFrom)} on. Compare them with a newer notice or receipt.`;
  if (hasStartAmounts) return 'These are start values. A council can have raised them: compare them with its notice or your last receipt.';
  return 'There are no start values for this place, because the sources differ. Take the amounts from its notice or your last receipt.';
}
