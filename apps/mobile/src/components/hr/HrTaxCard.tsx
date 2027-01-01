import { HrDecideBox } from '@/components/hr/HrCoverCard';
import { HrChoiceField, HrReasonField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { SelectField } from '@/components/SelectField';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrForm } from '@/hooks/use-hr-form';
import { companyToday } from '@/lib/hr/clock';
import type { EmployeeTax, HalfYearTax } from '@/lib/hr/employee-pay-types';
import { halfYearOf } from '@/lib/hr/salary-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { asksAboutRest, decidedText, isLater, laterOptions, TAX_WORDS, taxAmounts, taxFormOf, taxLinkText, taxProblems, taxReasonHelp, taxRequest, taxSteps, taxTitle, takenText, type TaxForm, type TaxOpenFor } from '@/lib/hr/tax-text';

export type HrTaxStep = 'CONFIRM' | 'TAKE_BACK' | TaxOpenFor;

/** Professional tax of a person, for each half-year that can be decided. Only the Owner and HR are told. The website's salary/TaxCard. */
export function HrTaxCard({ tax: { free, halfYears }, freeReason, isOwn, mayDecide, disabled, onStep }: {
  tax: EmployeeTax;
  freeReason: string | null;
  isOwn: boolean;
  mayDecide: boolean;
  disabled: boolean;
  onStep: (step: HrTaxStep, of: HalfYearTax) => void;
}) {
  return (
    <HrSection title={TAX_WORDS.title}>
      {free ? <HrText tone="strong">{TAX_WORDS.free}</HrText> : null}
      {free && freeReason ? <HrText>{`Reason: ${freeReason}`}</HrText> : null}
      {!free && halfYears.length === 0 ? <HrText>{TAX_WORDS.nothing}</HrText> : null}
      {isOwn && halfYears.some(({ open }) => open) ? <HrText tone="muted">{TAX_WORDS.ownerOnly}</HrText> : null}
      {halfYears.map((of, index) => <HalfYear key={of.halfYear} of={of} first={index === 0} mayDecide={mayDecide} disabled={disabled} onStep={(step) => onStep(step, of)} />)}
    </HrSection>
  );
}

function HalfYear({ of, first, mayDecide, disabled, onStep }: { of: HalfYearTax; first: boolean; mayDecide: boolean; disabled: boolean; onStep: (step: HrTaxStep) => void }) {
  const { open, why, link, reason } = of;
  const { confirm, choose, canWait, canTakeBack } = taxSteps(of);
  const name = halfYearOf(of.halfYear);
  const button = (label: string, step: HrTaxStep, variant: 'primary' | 'secondary' | 'ghost') => <Button label={label} variant={variant} size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`${label}, ${name}`} onPress={() => onStep(step)} />;
  const texts = [why, takenText(of, companyToday())].filter(Boolean);
  const decided = decidedText(of);
  const more = (
    <>
      {decided ? <HrText tone="muted">{decided}</HrText> : null}
      {reason ? <HrText>{`Reason: ${reason}`}</HrText> : null}
      {link ? <HrRow title={taxLinkText(link)} to={link} /> : null}
      {mayDecide && (confirm || choose || canWait || canTakeBack) ? (
        <HrButtons>
          {confirm ? button(confirm, 'CONFIRM', 'primary') : null}
          {choose ? button(choose, 'amount', 'secondary') : null}
          {canWait ? button(TAX_WORDS.later, 'month', 'secondary') : null}
          {canTakeBack ? button(TAX_WORDS.takeBack, 'TAKE_BACK', 'ghost') : null}
        </HrButtons>
      ) : null}
    </>
  );
  if (open) return <HrDecideBox title={taxTitle(of)} texts={texts}>{more}</HrDecideBox>;
  return (
    <HrItem first={first}>
      <HrText tone="strong">{taxTitle(of)}</HrText>
      {texts.map((text) => <HrText key={text}>{text}</HrText>)}
      {more}
    </HrItem>
  );
}

/** Chooses the professional tax of a person for a half-year, or a later month for it, as it was when the window opened. The website's salary/TaxDialog. */
export function HrTaxSheet({ person, of, openFor, version, month, sender, onClose }: {
  person: { id: string; name: string };
  of: HalfYearTax;
  openFor: TaxOpenFor;
  version: number;
  /** The one that the page is about before the start, or ''. */
  month: string;
  sender: HrSender;
  onClose: () => void;
}) {
  const form = useHrForm<TaxForm>({ start: taxFormOf(of, openFor), isTakenOnce: true, fields: [...(openFor === 'amount' ? ['amount'] : []), 'later', 'reason', 'hasRead'], names: { notBefore: 'later', confirmsRest: 'hasRead' } });
  const { values } = form;

  const save = () =>
    form.submit(taxProblems(of, values, openFor), async () => {
      if (!(await sender.send<unknown>([person.id], taxRequest(of, values, { employeeId: person.id, version, month })))) return STILL_SENDING;
      showToast(TAX_WORDS.decided);
      onClose();
    });

  return (
    <HrFormSheet title={`Professional tax for ${halfYearOf(of.halfYear)}`} subtitle={person.name} form={form} label="Save" disabled={form.changed !== null} onSave={() => void save()} onClose={onClose}>
      <HrSheetText>{of.why}</HrSheetText>
      {openFor === 'amount' ? <HrChoiceField label="Amount" choices={taxAmounts(of).map(({ value, label }) => ({ value, title: label }))} {...form.field('amount')} /> : null}
      <SelectField label="Not before" options={laterOptions(of)} {...form.field('later')} />
      {isLater(values) ? <HrSheetText tone="info">{TAX_WORDS.onTime}</HrSheetText> : null}
      <HrReasonField hint={taxReasonHelp(of, openFor)} {...form.field('reason')} />
      {/* Also when only the server knows of the rest: an own run can have taken a part of it since. */}
      {asksAboutRest(of, values) || values.hasRead || form.problem.fields.hasRead ? <HrYesNoField label={TAX_WORDS.rest} {...form.field('hasRead')} /> : null}
    </HrFormSheet>
  );
}
