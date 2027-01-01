import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrAmountLine } from '@/components/hr/HrAmounts';
import { HrChoiceField, HrDateField, HrTextField } from '@/components/hr/HrFields';
import { HrFold } from '@/components/hr/HrFold';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrButtons, HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrReasonSheet } from '@/components/hr/HrReasonSheet';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import type { HrRequest } from '@/lib/hr/answer-request';
import { companyToday } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import {
  addProblems, addRequest, addStart, amountBox, bandTexts, checkedText, confirmProblems, confirmRequest, confirmStart, hasName, kindsToAdd, PLACE_WORDS, placeText, removeRequest, shopFacts, shopProblems, shopRequest, shopStart, sourceText, STATE_OPTIONS,
  TAMIL_NADU, withHalfYear, type AddPlaceForm, type ConfirmForm, type LocalBodies, type LocalBody, type ShopPlaceForm, type ShopWithPlace,
} from '@/lib/hr/pay-places';
import { rupees } from '@/lib/hr/payroll-format';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** Each with the places as they were when the window opened. */
type Open = ({ what: 'ADD' } | { what: 'CONFIRM' | 'REMOVE'; place: LocalBody } | { what: 'SHOP'; shop: ShopWithPlace }) & { bodies: LocalBodies };
/** `month`: the one that Pay setup is about. */
type Props = { bodies: LocalBodies; month: string; mayChange: boolean; sender: HrSender };

/** Which shop is in which town or village, and what each of those takes. The website's PlacesCard. */
export function HrPayPlaces({ bodies, month, mayChange, sender }: Props) {
  const { places, shops, upTo } = bodies;
  const [open, setOpen] = useState<Open | null>(null);
  const close = () => setOpen(null);
  const bands = bandTexts(upTo);
  const small = { variant: 'secondary', size: 'sm', fullWidth: false, disabled: sender.busy } as const;

  return (
    <>
      <HrSection title="Professional tax">
        <HrText tone="muted">{places.length > 0 ? `${PLACE_WORDS.about} ${PLACE_WORDS.whose}` : PLACE_WORDS.addFirst}</HrText>
        {mayChange ? <HrButtons><Button label="Add a place" icon="add" {...small} onPress={() => setOpen({ what: 'ADD', bodies })} /></HrButtons> : null}
      </HrSection>
      {places.map((place) => (
        <HrFold key={place.id} title={place.name} summary={`${placeText(place)}${place.confirmed.length > 0 ? ` Confirmed from ${formatDate(place.confirmed[0].from)} on.` : ` ${PLACE_WORDS.notConfirmed}.`}`}>
          {mayChange ? (
            <HrButtons>
              <Button label="Confirm the amounts" {...small} accessibilityLabel={`Confirm the amounts of ${place.name}`} onPress={() => setOpen({ what: 'CONFIRM', place, bodies })} />
              <Button label="Remove" {...small} accessibilityLabel={`Remove ${place.name}`} onPress={() => setOpen({ what: 'REMOVE', place, bodies })} />
            </HrButtons>
          ) : null}
          {place.confirmed.map((confirmed, index) => (
            <HrItem key={confirmed.from} first={index === 0}>
              <HrText tone="strong">{`From ${formatDate(confirmed.from)}`}</HrText>
              {bands.map((text, band) => <HrAmountLine key={text} label={text} amount={rupees(confirmed.amounts[band])} />)}
              <HrText tone="muted">{checkedText(confirmed)}</HrText>
            </HrItem>
          ))}
        </HrFold>
      ))}
      {shops.length > 0 ? (
        <HrSection title="The place of each shop">
          {shops.map((shop, index) => (
            <HrItem key={shop.id} first={index === 0}>
              <HrText tone="strong">{shop.name}</HrText>
              <DetailField label="People" value={shop.people} />
              {shopFacts(shop, places).map(({ label, value }) => <DetailField key={label} label={label} value={value} />)}
              {mayChange ? <HrButtons><Button label="Set the place" {...small} accessibilityLabel={`Set the place of ${shop.name}`} onPress={() => setOpen({ what: 'SHOP', shop, bodies })} /></HrButtons> : null}
            </HrItem>
          ))}
        </HrSection>
      ) : null}
      {open?.what === 'ADD' ? <AddSheet bodies={open.bodies} sender={sender} onClose={close} /> : null}
      {open?.what === 'CONFIRM' ? <ConfirmSheet place={open.place} bodies={open.bodies} month={month} sender={sender} onClose={close} /> : null}
      {open?.what === 'SHOP' ? <ShopSheet shop={open.shop} bodies={open.bodies} sender={sender} onClose={close} /> : null}
      {open?.what === 'REMOVE' ? (
        <HrReasonSheet
          title={`Remove ${open.place.name}?`}
          follows={[PLACE_WORDS.removes]}
          label="Remove"
          danger
          done={PLACE_WORDS.done.remove}
          hasReason={false}
          request={() => removeRequest(open.place, open.bodies)}
          sendAs="setup"
          sender={sender}
          onClose={close}
        />
      ) : null}
    </>
  );
}

type SheetProps = { bodies: LocalBodies; sender: HrSender; onClose: () => void };
type Form = { submit: (missing: Record<string, string>, work: () => Promise<string | undefined>) => Promise<boolean> };

/** Sends one change, says that it is done and closes the window. */
async function saveIt({ form, missing, request, done, sender, onClose }: { form: Form; missing: Record<string, string>; request: HrRequest; done: string; sender: HrSender; onClose: () => void }) {
  const isSaved = await form.submit(missing, async () => ((await sender.send<LocalBodies>(['setup'], request)) ? undefined : STILL_SENDING));
  if (!isSaved) return;
  showToast(done);
  onClose();
}

function AddSheet({ bodies, sender, onClose }: SheetProps) {
  const form = useHrForm<AddPlaceForm>({ start: addStart(bodies), isTakenOnce: true, fields: ['name'] });
  const { values } = form;
  const save = () => saveIt({ form, missing: addProblems(values), request: addRequest(values), done: PLACE_WORDS.done.add, sender, onClose });
  return (
    <HrFormSheet title="Add a town or village" form={form} label="Add" disabled={form.changed !== null || sender.busy} onSave={() => void save()} onClose={onClose}>
      <HrChoiceField label="What it is" choices={kindsToAdd(bodies.places)} {...form.field('kind')} />
      {hasName(values) ? <HrTextField label="Name" maxLength={100} autoCapitalize="words" autoCorrect={false} {...form.field('name')} /> : null}
    </HrFormSheet>
  );
}

function ShopSheet({ shop, bodies, sender, onClose }: SheetProps & { shop: ShopWithPlace }) {
  const form = useHrForm<ShopPlaceForm>({ start: shopStart(shop, bodies), isTakenOnce: true, fields: ['state', 'localBodyId'] });
  const { values } = form;
  const isInside = values.state === TAMIL_NADU;
  const needsPlaces = isInside && bodies.places.length === 0;
  const save = () => saveIt({ form, missing: shopProblems(values), request: shopRequest(shop, values), done: PLACE_WORDS.done.shop, sender, onClose });
  return (
    <HrFormSheet title={`Where ${shop.name} is`} form={form} label="Save" disabled={needsPlaces || form.changed !== null || sender.busy} onSave={() => void save()} onClose={onClose}>
      <SelectField label="State" options={STATE_OPTIONS} {...form.field('state')} />
      {isInside && !needsPlaces ? <SelectField label="Town or village" placeholder="Choose a place" options={bodies.places.map(({ id, name }) => ({ value: id, label: name }))} {...form.field('localBodyId')} /> : null}
      {needsPlaces ? <HrSheetText tone="info">{PLACE_WORDS.addFirst}</HrSheetText> : null}
      {isInside ? null : <HrSheetText tone="warning">{`${PLACE_WORDS.outside.title}. ${PLACE_WORDS.outside.body}`}</HrSheetText>}
    </HrFormSheet>
  );
}

/** The amounts of a place from a half-year on, compared with a document of the place. */
function ConfirmSheet({ place, bodies, month, sender, onClose }: SheetProps & { place: LocalBody; month: string }) {
  const form = useHrForm<ConfirmForm>({ start: confirmStart(place, bodies, month), isTakenOnce: true, fields: ['from', 'amounts', 'document', 'documentDate'] });
  const { values, problem: { fields: errors } } = form;
  const bands = bandTexts(bodies.upTo);
  const save = () => saveIt({ form, missing: confirmProblems(values, bodies), request: confirmRequest(place, values, bodies), done: PLACE_WORDS.done.confirm, sender, onClose });
  return (
    <HrFormSheet title={`Professional tax of ${place.name}`} subtitle={`${PLACE_WORDS.amounts} ${PLACE_WORDS.whose}`} form={form} label="Confirm" disabled={form.changed !== null || sender.busy} onSave={() => void save()} onClose={onClose}>
      <SelectField label="From" value={values.from} options={bodies.halfYears.map((day) => ({ value: day, label: formatDate(day) }))} onChange={(from) => form.set(withHalfYear(place, bodies, from))} hint={PLACE_WORDS.fromHint} error={errors.from} />
      <HrSheetText>{sourceText(place, values.from)}</HrSheetText>
      {bands.map((text, band) => {
        const { error, ...field } = form.field(amountBox(band));
        // The last one is the highest, so what is still wrong with the amounts is wrong there.
        return <HrTextField key={text} label={text} keyboardType="number-pad" maxLength={6} {...field} error={error ?? (band === bands.length - 1 ? errors.amounts : undefined)} />;
      })}
      <HrTextField label="Checked against" hint={PLACE_WORDS.documentHint} maxLength={200} {...form.field('document')} />
      <HrDateField label="Date of that document" max={companyToday()} {...form.field('documentDate')} />
    </HrFormSheet>
  );
}
