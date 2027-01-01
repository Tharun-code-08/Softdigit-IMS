import { FormSection } from '@/components/FormSection';
import { HrDateField, HrMoneyField, HrTextField } from '@/components/hr/HrFields';
import { HrRow } from '@/components/hr/HrLinks';
import { HrNumberField, NOT_KEPT } from '@/components/hr/HrNumberField';
import { HrText } from '@/components/hr/HrParts';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrShopField } from '@/components/hr/HrShopField';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useDepartments } from '@/hooks/use-hr-employees';
import type { useHrForm } from '@/hooks/use-hr-form';
import { companyToday } from '@/lib/hr/clock';
import { departmentOptions, wordOptions } from '@/lib/hr/employee-choices';
import type { EmployeeValues } from '@/lib/hr/employee-form';
import { BANK_ELSEWHERE, EMPLOYEE_LABELS as LABELS, FORM_TEXT as TEXT, JOB_ELSEWHERE } from '@/lib/hr/employee-form-text';
import { EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, GENDERS, OTHER_IDS, PAY_TYPES, RELATIVES } from '@/lib/hr/employee-status';
import type { Employee, HiddenNumberField } from '@/lib/hr/employee-types';
import { employeePath } from '@/lib/hr/hr-links';

/** The parts of the form of a staff record. `record`: the one that is edited, null for a new one. */
type Form = ReturnType<typeof useHrForm<EmployeeValues>>;
type Part = { form: Form; record: Employee | null };

const FIRST_DAY = '1900-01-01';
/** Where the calendar opens for a birth date: most people who start are about this old. */
const YOUNG = 25;
const shopOf = (record: Employee | null) => (record?.shop ? { id: record.shop.id, name: record.shop.shopName } : null);

export function HrPersonalPart({ form, record, isPayHidden, hasNewerFields, under18 }: Part & { isPayHidden: boolean; hasNewerFields: boolean; under18: string | null }) {
  const { field } = form;
  const today = companyToday();
  return (
    <FormSection title="Personal details">
      <HrTextField label={LABELS.name} placeholder="Full name" maxLength={150} autoCapitalize="words" {...field('name')} />
      <HrTextField label={LABELS.employeeCode} placeholder="EMP-00001" maxLength={30} autoCapitalize="characters" hint={record ? undefined : TEXT.ownNumber} {...field('employeeCode')} />
      <HrTextField label={LABELS.phone} placeholder="+91 90000 00000" maxLength={20} keyboardType="phone-pad" editable={!isPayHidden} hint={isPayHidden ? TEXT.ownerPhone : TEXT.appPhone} {...field('phone')} />
      <HrTextField label={LABELS.email} placeholder="Enter email" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} {...field('email')} />
      <HrDateField label={LABELS.dateOfBirth} min={FIRST_DAY} max={today} start={`${Number(today.slice(0, 4)) - YOUNG}-01-01`} isOptional hint={under18 ?? undefined} {...field('dateOfBirth')} />
      {hasNewerFields ? (
        <>
          <SelectField label={LABELS.gender} options={wordOptions(GENDERS, 'Not entered', record?.gender ?? '')} {...field('gender')} />
          <HrTextField label={LABELS.fatherOrHusbandName} placeholder="Full name" maxLength={150} autoCapitalize="words" hint={TEXT.relative} {...field('fatherOrHusbandName')} />
          <SelectField label={LABELS.fatherOrHusband} options={[{ value: '', label: 'Not entered' }, ...RELATIVES]} {...field('fatherOrHusband')} />
        </>
      ) : null}
      <HrTextField label={LABELS.emergencyContact} placeholder="Name and phone" maxLength={200} {...field('emergencyContact')} />
      <HrTextField label={LABELS.address} placeholder="Enter address" maxLength={500} multiline {...field('address')} />
    </FormSection>
  );
}

/** `isElsewhere`: all of it is changed in the job history, each from its own day. */
export function HrJobPart({ form, record, isElsewhere }: Part & { isElsewhere: boolean }) {
  const { field, values } = form;
  const departments = useDepartments(!isElsewhere);
  if (record && isElsewhere) {
    return (
      <FormSection title="Job">
        <HrText tone="muted">{JOB_ELSEWHERE}</HrText>
        <HrRow title="Job history" to={employeePath(record.id, 'job')} />
      </FormSection>
    );
  }
  // The server's rule: not for somebody who had left before.
  const hadLeft = record?.status === 'EXITED' || record?.isActive === false;
  const todayIsSaved = values.status === 'EXITED' && !values.exitDate && !hadLeft;
  return (
    <FormSection title="Job details">
      <SelectField label={LABELS.departmentId} options={departmentOptions(departments.data, record?.department)} {...field('departmentId')} />
      {departments.isError && !departments.data ? <StaleNotice message="Could not load the list of departments." onRetry={() => void departments.refetch()} /> : null}
      <HrTextField label={LABELS.designation} placeholder="Enter designation" maxLength={100} autoCapitalize="words" {...field('designation')} />
      <SelectField label={LABELS.employmentType} options={[...EMPLOYMENT_TYPES]} {...field('employmentType')} />
      <HrShopField area="employees" label={LABELS.shopId} none="Office / none" current={shopOf(record)} {...field('shopId')} />
      <HrPersonField label={LABELS.reportsTo} none="No manager" excludeId={record?.id} hint={TEXT.manager} {...field('reportsTo')} />
      <SelectField label={LABELS.status} options={[...EMPLOYEE_STATUSES]} {...field('status')} />
      <HrDateField label={LABELS.joiningDate} min={FIRST_DAY} isOptional {...field('joiningDate')} />
      <HrDateField label={LABELS.exitDate} min={FIRST_DAY} isOptional hint={todayIsSaved ? TEXT.todayIsSaved : TEXT.leaving} {...field('exitDate')} />
    </FormSection>
  );
}

export function HrPayPart({ form, hasBasicPay, hasSalaryPage }: Part & { hasBasicPay: boolean; hasSalaryPage: boolean }) {
  return (
    <FormSection title="Pay">
      <SelectField label={LABELS.payType} options={[...PAY_TYPES]} hint={hasSalaryPage ? TEXT.salaryTab : undefined} {...form.field('payType')} />
      {hasBasicPay ? <HrMoneyField label={LABELS.basicSalary} hint={TEXT.basicPay} {...form.field('basicSalary')} /> : null}
    </FormSection>
  );
}

/** A number as it is typed, and which saved ones go with the next save. */
const numberAs = (name: HiddenNumberField, value: string, removed: readonly HiddenNumberField[]) => ({ [name]: value, removed }) as Partial<EmployeeValues>;
/** With the saved number removed, or kept again. */
const toggledNumber = ({ removed }: EmployeeValues, name: HiddenNumberField) => numberAs(name, '', removed.includes(name) ? removed.filter((other) => other !== name) : [...removed, name]);
/** A saved number goes with the next save or stays, and a new one that is typed takes its place. */
function numberField({ values, set, problem }: Form, record: Employee | null, name: HiddenNumberField, toggled = () => toggledNumber(values, name)) {
  return {
    saved: record?.[name],
    isRemoved: values.removed.includes(name),
    value: values[name],
    error: problem.fields[name] as string | undefined,
    onChange: (value: string) => set(numberAs(name, value, values.removed.filter((other) => other !== name))),
    onToggle: () => set(toggled()),
  };
}

/** `opened`: what was there when the form was opened. `isElsewhere`: accounts have a page of their own. `needsYes`: the person has not said yes to the bank text of the privacy notice. */
export function HrBankPart({ form, record, opened, isElsewhere, needsYes }: Part & { opened: EmployeeValues; isElsewhere: boolean; needsYes: boolean }) {
  const { field, values, set } = form;
  if (isElsewhere) {
    return (
      <FormSection title="Bank">
        <HrText tone="muted">{record ? BANK_ELSEWHERE : TEXT.bankLater}</HrText>
        {record ? <HrRow title="Bank and pay" to={employeePath(record.id, 'bank')} /> : null}
      </FormSection>
    );
  }
  if (needsYes) {
    const isRemoved = values.removed.includes('bankAccountNumber');
    const hasData = Boolean(record && (record.bankAccountNumber || record.bankAccountName || record.bankIfsc || record.upiId));
    // The holder, the IFSC code and the UPI ID go and come back with the number.
    const { bankAccountName, bankIfsc, upiId } = opened;
    const toggle = () => set({ ...toggledNumber(values, 'bankAccountNumber'), ...(isRemoved ? { bankAccountName, bankIfsc, upiId } : { bankAccountName: '', bankIfsc: '', upiId: '' }) });
    return (
      <FormSection title="Bank">
        <HrText tone="muted">{record ? TEXT.yesMissing : TEXT.yesLater}</HrText>
        {hasData ? <HrText>{isRemoved ? TEXT.bankGoes : TEXT.bankStays}</HrText> : null}
        {hasData ? <Button label={isRemoved ? TEXT.keepBank : TEXT.removeBank} variant="ghost" size="sm" fullWidth={false} onPress={toggle} /> : null}
      </FormSection>
    );
  }
  const ifsc = field('bankIfsc');
  return (
    <FormSection title="Bank">
      <HrTextField label={LABELS.bankAccountName} placeholder="Name on the account" maxLength={150} autoCapitalize="words" {...NOT_KEPT} {...field('bankAccountName')} />
      <HrNumberField label={LABELS.bankAccountNumber} placeholder="Enter account number" keyboardType="number-pad" maxLength={30} {...numberField(form, record, 'bankAccountNumber')} />
      <HrTextField label={LABELS.bankIfsc} placeholder="HDFC0000123" autoCapitalize="characters" {...NOT_KEPT} {...ifsc} onChange={(value) => ifsc.onChange(value.replace(/\s/g, '').toUpperCase())} />
      <HrTextField label={LABELS.upiId} placeholder="name@bank" maxLength={50} autoCapitalize="none" keyboardType="email-address" {...NOT_KEPT} {...field('upiId')} />
    </FormSection>
  );
}

export function HrIdPart({ form, record }: Part) {
  const { field, values, set } = form;
  const number = (name: HiddenNumberField, toggled?: () => Partial<EmployeeValues>) => numberField(form, record, name, toggled);
  const isOtherRemoved = values.removed.includes('idProofNumber');
  /** What the ID is goes with its number. */
  const toggledOther = () => ({ ...toggledNumber(values, 'idProofNumber'), idProofType: isOtherRemoved ? (record?.idProofType ?? '') : '' });
  /** Without another ID there is no number of it either. Choosing one again keeps the saved number. */
  function chooseOther(idProofType: string) {
    const turns = !!record?.idProofNumber && isOtherRemoved !== !idProofType;
    set({ ...(turns ? toggledNumber(values, 'idProofNumber') : {}), idProofType });
  }
  const other = field('idProofType');
  return (
    <FormSection title="ID numbers">
      <HrNumberField label={LABELS.panNumber} placeholder="ABCDE1234F" maxLength={30} autoCapitalize="characters" {...number('panNumber')} />
      <HrNumberField label={LABELS.uanNumber} placeholder="12 digits" maxLength={30} keyboardType="number-pad" {...number('uanNumber')} />
      <HrNumberField label={LABELS.esiNumber} placeholder="10 digits" maxLength={30} keyboardType="number-pad" {...number('esiNumber')} />
      <HrTextField label={LABELS.aadhaarLast4} placeholder="1234" maxLength={30} keyboardType="number-pad" hint={TEXT.aadhaar} {...NOT_KEPT} {...field('aadhaarLast4')} />
      <SelectField label={LABELS.idProofType} {...other} options={wordOptions(OTHER_IDS, 'None', record?.idProofType ?? '')} onChange={chooseOther} />
      <HrNumberField label={LABELS.idProofNumber} placeholder="Number of the other ID" maxLength={30} autoCapitalize="characters" {...number('idProofNumber', toggledOther)} />
    </FormSection>
  );
}
