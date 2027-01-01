import { HrChoiceField, HrDateField, HrReasonField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrText } from '@/components/hr/HrParts';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrShops } from '@/hooks/use-hr-setup';
import { checkInProblems, CHECK_IN_WORDS, NO_HOME_SHOP, otherRulesText, ruleText, setCheckInRequest, shopChoices, startCheckIn, WAYS, WAY_CHOICES, type PersonCheckInRules } from '@/lib/hr/check-in-text';
import { companyToday } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** From which day on somebody checks in in another way. The website's employees/CheckInRuleDialog. `rules`: as they were when it was opened. */
export function HrCheckInWaySheet({ employeeId, name, rules, sender, onClose }: { employeeId: string; name: string; rules: PersonCheckInRules; sender: HrSender; onClose: () => void }) {
  const { now, homeShop } = rules;
  // A second line for the same day takes the place of the first one, so sending it again does no harm.
  const form = useHrForm({ start: startCheckIn(rules, companyToday()), isTakenOnce: true });
  const { way, shopIds, outside, from } = form.values;
  const others = otherRulesText(rules, from);

  async function save() {
    const done = await form.submit(checkInProblems(form.values), async () => {
      const sent = await sender.send([employeeId], setCheckInRequest(employeeId, form.values));
      if (!sent) return STILL_SENDING;
    });
    if (!done) return;
    showToast(`From ${formatDate(from)}: ${WAYS[way].title}`);
    onClose();
  }

  return (
    <HrFormSheet title={CHECK_IN_WORDS.title} subtitle={`${name}. Now “${now ? ruleText(now, homeShop) : WAYS.PHONE.title}”`} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      {/* With the values of all the others, so that no field that goes out of sight stays marked. */}
      <HrChoiceField choices={WAY_CHOICES} {...form.field('way')} onChange={(next) => form.set({ ...form.values, way: next })} />
      {way === 'PHONE' ? (
        <>
          <HrSheetText>{homeShop ? `${homeShop.name} is the home shop. They can always check in there.` : `${NO_HOME_SHOP}.`}</HrSheetText>
          <OtherShops rules={rules} chosen={shopIds} onChange={(next) => form.set({ shopIds: next })} error={form.problem.fields.shopIds} />
          <HrYesNoField label={CHECK_IN_WORDS.outside} hint={homeShop ? 'Without this, the rule of the home shop decides.' : undefined} value={outside} onChange={(next) => form.set({ outside: next })} error={form.problem.fields.outside} />
        </>
      ) : null}
      <HrDateField label="From which day" hint={CHECK_IN_WORDS.days} {...form.field('from')} />
      {others ? <HrSheetText tone="info">{others}</HrSheetText> : null}
      <HrReasonField hint={`Required. ${CHECK_IN_WORDS.reason}`} {...form.field('reason')} />
    </HrFormSheet>
  );
}

function OtherShops({ rules, chosen, onChange, error }: { rules: PersonCheckInRules; chosen: readonly string[]; onChange: (ids: string[]) => void; error?: string }) {
  const shops = useHrShops();
  const choices = shopChoices(shops.data ?? [], rules);
  return (
    <>
      {shops.isError && !shops.data ? <StaleNotice message="Could not load the list of shops." onRetry={() => void shops.refetch()} /> : null}
      {choices.length > 0 ? <HrText tone="strong">Other allowed shops</HrText> : null}
      {choices.map(({ id, name }) => <HrYesNoField key={id} label={name} value={chosen.includes(id)} onChange={(isOn) => onChange(isOn ? [...chosen, id] : chosen.filter((one) => one !== id))} />)}
      {error ? <HrSheetText tone="problem">{error}</HrSheetText> : null}
    </>
  );
}
