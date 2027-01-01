import { useState } from 'react';
import { router } from 'expo-router';
import { FormSection } from '@/components/FormSection';
import { HrBankPart, HrIdPart, HrJobPart, HrPayPart, HrPersonalPart } from '@/components/hr/HrEmployeeFormParts';
import { HrFormPage } from '@/components/hr/HrForm';
import { HrLocked, HrNoScreenshots, HrText } from '@/components/hr/HrParts';
import { HrTextField } from '@/components/hr/HrFields';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useAccountsOfPerson, useBankYes, usePayStart } from '@/hooks/use-hr-employee-facts';
import { readEmployee, STAFF_CHANGED } from '@/hooks/use-hr-employees';
import { useHrForm } from '@/hooks/use-hr-form';
import { useHrNoticeFacts } from '@/hooks/use-hr-notice';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { companyToday } from '@/lib/hr/clock';
import { employeeChanges, employeeFormErrors, employeeValues, newEmployee, refusalWithField, savedText, SERVER_NAMES, type EmployeeValues } from '@/lib/hr/employee-form';
import { EMPLOYEE_LABELS, FORM_TEXT } from '@/lib/hr/employee-form-text';
import { ownRecordNote, PAY_HIDDEN_NOTE, recordRights } from '@/lib/hr/employee-record';
import type { Employee, SavedEmployee } from '@/lib/hr/employee-types';
import { employeePage, employeesPage } from '@/lib/hr/hr-pages';
import { under18Text } from '@/lib/hr/job-text';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { useAuthStore } from '@/store/authStore';

const PERSONAL = ['name', 'employeeCode', 'email', 'phone', 'dateOfBirth', 'emergencyContact', 'address', 'notes'];
const RELATIVE = ['gender', 'fatherOrHusbandName', 'fatherOrHusband'];
const PAY = ['payType', 'basicSalary'];
const BANK = ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId'] as const;
const NUMBERS = ['panNumber', 'uanNumber', 'esiNumber', 'aadhaarLast4', 'idProofType', 'idProofNumber'];
const JOB = ['departmentId', 'designation', 'employmentType', 'shopId', 'reportsTo', 'status', 'joiningDate', 'exitDate'];

/** Long enough to read which other person has the same name. */
const SAME_NAME_MS = 12_000;

/**
 * A new staff record, or the same form for one who is there already. An edit sends only what was changed. Pay, bank details and
 * ID numbers show only to those who may change them. `hasJobPage`: the job, the joining day and the last day are changed in the job
 * history, where each change gets its day and its reason. The website's EmployeeFormPage.
 */
export function HrEmployeeForm({ employee, hasJobPage }: { employee: Employee | null; hasJobPage: boolean }) {
  // The fields of the job do not come and go while somebody types.
  const [isJobElsewhere] = useState(hasJobPage);
  const rights = useHrRights();
  const user = useAuthStore((s) => s.user);
  const sender = useHrSender(STAFF_CHANGED);

  // These are there in a company with the newer parts of HR, and a server from before them has no version of the record.
  const settings = useHrSettingKeys();
  const hasSettings = (settings.data ?? []).length > 0;
  const attendance = useHrAttendanceOn();

  /** The record that says what may be seen here: after "Reload" the one of now. */
  const [seen, setSeen] = useState(employee);
  const { isOwn, isPayHidden, canSeePay, canSeeBank: canSetBank } = recordRights(seen, rights, user);
  const hasBankRight = rights.holds('employee:private');
  // Somebody may change pay without seeing it, but not where the bank fields they may see were left out.
  const canSetPay = rights.holds('payroll:manage') && !isPayHidden && (canSetBank || !hasBankRight);
  const hasNewerFields = hasSettings && (!employee || employee.version !== undefined);
  const hasNumbers = canSetBank && hasNewerFields && !isOwn;

  // With the new payroll the pay and the accounts have pages of their own, each from a day on.
  const payStart = usePayStart(canSeePay);
  const accounts = useAccountsOfPerson(employee?.id ?? '', employee !== null && canSetBank && canSeePay);
  const notice = useHrNoticeFacts(canSetBank);
  const asksForYes = notice.data?.bankYesNeeded === true;
  const saidYes = useBankYes(employee?.id ?? '', employee !== null && asksForYes);

  // Where a refusal can be marked: what stands on the screen now. The rest is said above the button.
  const fields = [
    ...PERSONAL, ...(hasNewerFields ? RELATIVE : []), ...(canSetPay ? PAY : []), ...(canSetBank ? BANK : []), ...(hasNumbers ? NUMBERS : []), ...(isJobElsewhere ? [] : JOB),
  ];
  async function readAgain(id: string): Promise<EmployeeValues> {
    const now = await readEmployee(id);
    setSeen(now);
    return employeeValues(now);
  }
  const form = useHrForm<EmployeeValues>({
    start: employeeValues(employee),
    // The version of the record lets the same change through only once. A new record has nothing like it.
    isTakenOnce: employee?.version !== undefined,
    ...(employee ? { read: () => readAgain(employee.id) } : {}),
    fields,
    names: SERVER_NAMES,
  });
  const { values } = form;
  const { record } = values;

  // What was typed in a field before it was known that it belongs elsewhere stays on the screen.
  const opened = employeeValues(record);
  const hasSalaryPage = !!payStart.data;
  const hasBasicPay = !hasSalaryPage || values.basicSalary !== opened.basicSalary;
  const hasTypedBank = values.removed.includes('bankAccountNumber') || BANK.some((key) => values[key] !== opened[key]);
  const isBankElsewhere = !!(record ? accounts.data : payStart.data) && !hasTypedBank;
  const needsBankYes = asksForYes && (!record || saidYes.data === false);

  // Only where it makes a difference.
  const today = companyToday();
  const startsOn = values.joiningDate > today ? values.joiningDate : today;
  const under18 = attendance.data || hasSettings ? under18Text(values.dateOfBirth, startsOn, attendance.data === true) : null;

  /** Back to the page that opened the form. An address opened by itself has nothing to go back to. */
  const goBack = () => (router.canGoBack() ? router.back() : router.replace(employee ? employeePage(employee.id) : employeesPage));

  async function save() {
    const payload = record ? employeeChanges(record, values) : newEmployee(values, hasNewerFields);
    const wrong = employeeFormErrors(values, payload, record !== null);
    if (record && Object.keys(wrong).length === 0 && Object.keys(payload).length === 0) return form.leave(goBack);

    const answer: { saved: SavedEmployee | null } = { saved: null };
    const isDone = await form.submit(wrong, async () => {
      const request = record
        ? { method: 'PATCH' as const, path: `/employees/${encodeURIComponent(record.id)}`, body: record.version === undefined ? payload : { ...payload, version: record.version } }
        : { path: '/employees', body: payload };
      const sent = await sender.send<SavedEmployee>([record?.id ?? 'new'], request).catch((error: unknown) => {
        throw refusalWithField(error);
      });
      if (!sent) return STILL_SENDING;
      answer.saved = sent.data;
    });
    const { saved } = answer;
    if (!isDone || !saved) return;
    const hasNamesake = (saved.sameNameAs ?? []).length > 0;
    showToast(savedText(saved, record === null), hasNamesake ? 'info' : 'success', hasNamesake ? SAME_NAME_MS : undefined);
    form.leave(() => (record ? goBack() : router.replace(employeePage(saved.id))));
  }

  const shared = { form, record };
  return (
    <HrFormPage form={form} label={record ? 'Save changes' : 'Save employee'} onSave={() => void save()}>
      {canSetBank || canSetPay ? <HrNoScreenshots /> : null}
      <HrText tone="muted">{FORM_TEXT.intro}</HrText>
      {isOwn ? <HrLocked>{ownRecordNote(hasSettings)}</HrLocked> : null}
      {isPayHidden ? <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked> : null}
      {settings.isError && !settings.data ? <StaleNotice message="Could not load every field of this form." onRetry={() => void settings.refetch()} /> : null}
      <HrPersonalPart {...shared} isPayHidden={isPayHidden} hasNewerFields={hasNewerFields} under18={under18} />
      <HrJobPart {...shared} isElsewhere={isJobElsewhere} />
      {canSetPay ? <HrPayPart {...shared} hasBasicPay={hasBasicPay} hasSalaryPage={hasSalaryPage} /> : null}
      {canSetBank ? <HrBankPart {...shared} opened={opened} isElsewhere={isBankElsewhere} needsYes={needsBankYes} /> : null}
      {hasNumbers ? <HrIdPart {...shared} /> : null}
      <FormSection title={EMPLOYEE_LABELS.notes}>
        <HrTextField accessibilityLabel={EMPLOYEE_LABELS.notes} placeholder="Anything else worth keeping on record" maxLength={1000} multiline {...form.field('notes')} />
      </FormSection>
    </HrFormPage>
  );
}
