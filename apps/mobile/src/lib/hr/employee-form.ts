import { describeError, refusalDetails } from '@/lib/errors';
import { EMPLOYEE_LABELS } from '@/lib/hr/employee-form-text';
import type { Employee, EmployeePayload, HiddenNumberField, SavedEmployee } from '@/lib/hr/employee-types';
import { amountOf } from '@/lib/hr/money-field';
import type { PersonRef } from '@/lib/hr/people';

/** The form of a staff record: what is typed, what is sent, and what is wrong with it. The website's features/hr/employees/employee-form. */
export type EmployeeForm = {
  employeeCode: string;
  name: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  gender: string;
  fatherOrHusbandName: string;
  fatherOrHusband: string;
  departmentId: string;
  designation: string;
  employmentType: string;
  joiningDate: string;
  exitDate: string;
  status: string;
  /** Whole, so that the field can show the name. */
  reportsTo: PersonRef | null;
  shopId: string;
  payType: string;
  basicSalary: string;
  bankAccountName: string;
  /** Only a newly typed number, here and for the other hidden numbers. The saved one is masked, so it is shown beside the field and never sent back. */
  bankAccountNumber: string;
  bankIfsc: string;
  upiId: string;
  panNumber: string;
  uanNumber: string;
  esiNumber: string;
  aadhaarLast4: string;
  idProofType: string;
  idProofNumber: string;
  /** The saved numbers that go with the save. */
  removed: readonly HiddenNumberField[];
  emergencyContact: string;
  address: string;
  notes: string;
};

export const emptyForm = (): EmployeeForm => ({
  employeeCode: '', name: '', email: '', phone: '', dateOfBirth: '', gender: '', fatherOrHusbandName: '', fatherOrHusband: '',
  departmentId: '', designation: '', employmentType: 'FULL_TIME', joiningDate: '', exitDate: '', status: 'ACTIVE', reportsTo: null, shopId: '',
  payType: 'MONTHLY', basicSalary: '', bankAccountName: '', bankAccountNumber: '', bankIfsc: '', upiId: '',
  panNumber: '', uanNumber: '', esiNumber: '', aadhaarLast4: '', idProofType: '', idProofNumber: '', removed: [],
  emergencyContact: '', address: '', notes: '',
});

/** The server sends a day with a time behind it. */
export const dayPart = (value: string | null | undefined): string => value?.slice(0, 10) ?? '';

/** Needs the full record: a row of the list has no pay, bank, manager or address. */
export function formFromEmployee(e: Employee): EmployeeForm {
  return {
    ...emptyForm(),
    employeeCode: e.employeeCode ?? '',
    name: e.name ?? '',
    email: e.email ?? '',
    phone: e.phone ?? '',
    dateOfBirth: dayPart(e.dateOfBirth),
    gender: e.gender ?? '',
    fatherOrHusbandName: e.fatherOrHusbandName ?? '',
    fatherOrHusband: e.fatherOrHusband ?? '',
    departmentId: e.department?.id ?? e.departmentId ?? '',
    designation: e.designation ?? '',
    employmentType: e.employmentType ?? 'FULL_TIME',
    joiningDate: dayPart(e.joiningDate),
    exitDate: dayPart(e.exitDate),
    status: e.status ?? 'ACTIVE',
    reportsTo: e.reportsTo ?? null,
    shopId: e.shop?.id ?? e.shopId ?? '',
    payType: e.payType ?? 'MONTHLY',
    basicSalary: e.basicSalary ?? '',
    bankAccountName: e.bankAccountName ?? '',
    bankIfsc: e.bankIfsc ?? '',
    upiId: e.upiId ?? '',
    aadhaarLast4: e.aadhaarLast4 ?? '',
    idProofType: e.idProofType ?? '',
    emergencyContact: e.emergencyContact ?? '',
    address: e.address ?? '',
    notes: e.notes ?? '',
  };
}

/** The form with the record it was opened with: after somebody else has changed it, both are of now. Null for a new one. */
export type EmployeeValues = EmployeeForm & { record: Employee | null };
export const employeeValues = (record: Employee | null): EmployeeValues => ({ record, ...(record ? formFromEmployee(record) : emptyForm()) });

/** Null clears a field. What is undefined is not sent at all. */
const clearable = (value: string): string | null => value.trim() || null;

export function employeePayload(form: EmployeeForm): EmployeePayload {
  return {
    employeeCode: form.employeeCode.trim() || undefined,
    name: form.name.trim(),
    email: clearable(form.email),
    phone: clearable(form.phone),
    dateOfBirth: clearable(form.dateOfBirth),
    gender: clearable(form.gender),
    fatherOrHusbandName: clearable(form.fatherOrHusbandName),
    fatherOrHusband: form.fatherOrHusband || null,
    departmentId: form.departmentId || null,
    designation: clearable(form.designation),
    employmentType: form.employmentType,
    joiningDate: clearable(form.joiningDate),
    exitDate: clearable(form.exitDate),
    status: form.status,
    reportsToId: form.reportsTo?.id ?? null,
    shopId: form.shopId || null,
    payType: form.payType,
    basicSalary: amountOf(form.basicSalary),
    bankAccountName: clearable(form.bankAccountName),
    bankAccountNumber: clearable(form.bankAccountNumber),
    bankIfsc: clearable(form.bankIfsc)?.toUpperCase() ?? null,
    upiId: clearable(form.upiId),
    panNumber: clearable(form.panNumber),
    uanNumber: clearable(form.uanNumber),
    esiNumber: clearable(form.esiNumber),
    aadhaarLast4: clearable(form.aadhaarLast4),
    idProofType: clearable(form.idProofType),
    idProofNumber: clearable(form.idProofNumber),
    emergencyContact: clearable(form.emergencyContact),
    address: clearable(form.address),
    notes: clearable(form.notes),
  } as EmployeePayload;
}

/** What the newer parts of HR added to the form. A server from before them does not know the names. */
const NEWER_FIELDS = ['gender', 'fatherOrHusbandName', 'fatherOrHusband', 'panNumber', 'uanNumber', 'esiNumber', 'aadhaarLast4', 'idProofType', 'idProofNumber'] as const;

/** A new record. The form has the newer fields only in a company with the newer parts of HR. */
export function newEmployee(form: EmployeeForm, hasNewerFields: boolean): EmployeePayload {
  const payload = employeePayload(form);
  if (!hasNewerFields) NEWER_FIELDS.forEach((field) => delete payload[field]);
  return payload;
}

const PAY_FIELDS = ['payType', 'basicSalary'] as const;
export const PRIVATE_FIELDS = ['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId', 'panNumber', 'uanNumber', 'esiNumber', 'aadhaarLast4', 'idProofType', 'idProofNumber'] as const;

/** The server leaves out what this person may not see. A field that is only empty is null. */
export const wasShown = (loaded: Employee, fields: readonly (keyof Employee)[]) => fields.some((field) => loaded[field] !== undefined);

/**
 * Only the fields that differ from the loaded record. Both sides go through the same clean-up, so stored spaces,
 * "35000.00" against 35000 or a lower-case IFSC never count as a change. Hidden pay, and bank and ID fields the server did
 * not show, are never sent, also not empty ones: it would refuse the whole save. Pay that is not hidden is sent also by
 * somebody who may change it without seeing it.
 */
export function employeeChanges(loaded: Employee, form: EmployeeForm): EmployeePayload {
  const before = employeePayload(formFromEmployee(loaded)) as Record<string, unknown>;
  const after = employeePayload(form) as Record<string, unknown>;
  const changes = Object.fromEntries(Object.entries(after).filter(([key, value]) => value !== before[key])) as EmployeePayload;
  for (const field of form.removed) if (!changes[field]) changes[field] = null;
  if (loaded.payHidden && !wasShown(loaded, PAY_FIELDS)) PAY_FIELDS.forEach((field) => delete changes[field]);
  if (!wasShown(loaded, PRIVATE_FIELDS)) PRIVATE_FIELDS.forEach((field) => delete changes[field]);
  return changes;
}

/** What is wrong with the form before it is sent, by field. A date comes from the calendar, so it is always a whole one. */
export function employeeFormErrors(form: EmployeeForm, payload: EmployeePayload, editing: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) errors.name = 'Full name is required';
  // A new record left blank is numbered by the server; an existing one must keep a number.
  if (editing && !form.employeeCode.trim()) errors.employeeCode = 'Employee number is required';
  // The name and whose it is go together, and so do an ID number and what it is.
  const relative = form.fatherOrHusbandName.trim();
  if ('fatherOrHusbandName' in payload || 'fatherOrHusband' in payload) {
    if (relative && !form.fatherOrHusband) errors.fatherOrHusband = 'Choose whether this is the father or the husband.';
    if (!relative && form.fatherOrHusband) errors.fatherOrHusbandName = 'Type the name, or choose neither.';
  }
  if (payload.idProofNumber && !form.idProofType) errors.idProofType = 'Choose which ID this is.';
  // Before a whole number is sent anywhere.
  if (payload.aadhaarLast4 && !/^\d{4}$/.test(payload.aadhaarLast4)) errors.aadhaarLast4 = 'Type only the last four digits.';
  return errors;
}

/** "bankIfsc must be shorter than or equal to 11 characters": with the name of the form in place of the server's own. */
function withLabel(field: string, message: string): string {
  const label = (EMPLOYEE_LABELS as Record<string, string | undefined>)[field];
  return label && message.startsWith(`${field} `) ? label + message.slice(field.length) : message;
}
/** The fields whose own name the server writes into a sentence without saying which field it is about. */
const IN_SENTENCES = ['dateOfBirth', 'joiningDate', 'exitDate', 'basicSalary'] as const;
/** What the server calls something else than the form. */
export const SERVER_NAMES: Record<string, string> = { managerId: 'reportsTo', reportsToId: 'reportsTo' };

/** The same refusal with the names of the form, and with the field that it is about where the server names none: then a form marks that field (hooks/use-hr-form). */
export function refusalWithField(error: unknown): unknown {
  const { code, message, status, fields } = describeError(error, '');
  const refused = (words: string, details: object) => ({ response: { status, data: { error: { code, message: words, details } } } });
  const about = (field: string, words: string) => refused(words, { field });
  const named = Object.entries(fields).map(([path, words]) => ({ path, message: withLabel(path, words) }));
  if (named.length > 0) return refused(named.map((one) => one.message).join('. '), named);
  if (code === 'DUPLICATE_RECORD') {
    const { recordId, recordName, isArchived } = refusalDetails(error);
    if (typeof recordId !== 'string') return error;
    return about('employeeCode', `This employee number is already used by ${typeof recordName === 'string' ? recordName : 'another employee'}${isArchived === true ? ' (archived)' : ''}. Type another one.`);
  }
  if (code === 'LAST_DAY_IN_PAST') return about('exitDate', message);
  if (code === 'DEPARTMENT_ARCHIVED') return about('departmentId', message);
  // Such as "exitDate must not be before the joining date".
  const field = IN_SENTENCES.find((name) => message.startsWith(`${name} `));
  return field ? about(field, withLabel(field, message)) : error;
}

/** "Another Kumar is on record: EMP-00012", or null when nobody else has the name. */
export function sameNameMessage(saved: SavedEmployee): string | null {
  const others = saved.sameNameAs ?? [];
  if (others.length === 0) return null;
  const codes = others.map((o) => (o.isActive ? o.employeeCode : `${o.employeeCode} (archived)`)).join(', ');
  return others.length === 1 ? `Another ${saved.name} is on record: ${codes}` : `Others named ${saved.name} are on record: ${codes}`;
}

/** What is said after a save, in one message: this app shows one at a time. */
export function savedText(saved: SavedEmployee, isNew: boolean): string {
  const done = isNew ? 'Employee added' : 'Employee updated';
  return [saved.bankWaits ? `${done}. The bank details wait for the Owner.` : done, sameNameMessage(saved)].filter(Boolean).join('\n');
}
