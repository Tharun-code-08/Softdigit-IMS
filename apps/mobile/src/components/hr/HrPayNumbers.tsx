import { useState } from 'react';
import { DetailField } from '@/components/DetailField';
import { HrChoiceField, HrDateField, HrTextField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrButtons, HrSection } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { readPaySetup } from '@/hooks/use-hr-pay-setup';
import { companyToday } from '@/lib/hr/clock';
import type { ShopWithPlace } from '@/lib/hr/pay-places';
import { numbersProblems, numbersRequest, numbersStart, registrationText, SETUP_WORDS, shopsToChoose, YES_OR_NO, type NumbersForm } from '@/lib/hr/pay-setup-form';
import type { PaySetup } from '@/lib/hr/pay-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

type Props = { setup: PaySetup; shops: readonly ShopWithPlace[]; sender: HrSender };

/** The registration for PF and ESI, and the shop for people without one. The website's NumbersCard. */
export function HrPayNumbers({ setup, shops, mayChange, sender }: Props & { mayChange: boolean }) {
  const [isOpen, setOpen] = useState(false);
  const { pfRegistered, pfSince, pfCode, esiRegistered, esiSince, esiCode, defaultShopId, warnings } = setup;
  return (
    <>
      <HrSection title="PF, ESI and default shop">
        <DetailField label="PF" value={registrationText(pfRegistered, pfSince, pfCode)} />
        <DetailField label="ESI" value={registrationText(esiRegistered, esiSince, esiCode)} />
        <DetailField label="Default shop" value={shops.find(({ id }) => id === defaultShopId)?.name ?? 'Not chosen yet'} />
        {warnings.map((warning) => <HrSheetText key={warning} tone="warning">{warning}</HrSheetText>)}
        {mayChange ? <HrButtons><Button label="Change" variant="secondary" size="sm" fullWidth={false} disabled={sender.busy} accessibilityLabel="Change PF, ESI and default shop" onPress={() => setOpen(true)} /></HrButtons> : null}
      </HrSection>
      {isOpen ? <NumbersSheet setup={setup} shops={shops} sender={sender} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

const REGISTRATIONS = [{ what: 'PF', is: 'pfRegistered', code: 'pfCode', since: 'pfSince' }, { what: 'ESI', is: 'esiRegistered', code: 'esiCode', since: 'esiSince' }] as const;

function NumbersSheet({ setup, shops, sender, onClose }: Props & { onClose: () => void }) {
  const [offered] = useState(() => shopsToChoose(shops, setup));
  const form = useHrForm<NumbersForm>({ start: numbersStart(setup, offered), isTakenOnce: true, read: async () => numbersStart(await readPaySetup(), offered) });
  const { values } = form;

  async function save() {
    const isSaved = await form.submit(numbersProblems(values), async () => {
      const sent = await sender.send<PaySetup>(['setup'], numbersRequest(values));
      if (!sent) return STILL_SENDING;
    });
    if (!isSaved) return;
    showToast(SETUP_WORDS.saved);
    onClose();
  }

  return (
    <HrFormSheet title="PF, ESI and default shop" form={form} label="Save" disabled={sender.busy} onSave={() => void save()} onClose={onClose}>
      {REGISTRATIONS.flatMap(({ what, is, code, since }) => [
        <HrChoiceField key={is} label={`Registered for ${what}`} choices={YES_OR_NO} {...form.field(is)} />,
        ...(values[is] === 'yes' ? [
          <HrTextField key={code} label={`${what} code`} maxLength={30} autoCapitalize="characters" autoCorrect={false} autoComplete="off" {...form.field(code)} />,
          <HrDateField key={since} label={`Registered for ${what} since`} max={companyToday()} {...form.field(since)} />,
        ] : []),
      ])}
      <SelectField label="Default shop" placeholder="Choose a shop" options={offered} hint={SETUP_WORDS.shopHint} {...form.field('defaultShopId')} />
    </HrFormSheet>
  );
}
