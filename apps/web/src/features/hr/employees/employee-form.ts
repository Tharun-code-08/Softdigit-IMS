import type { Employee, EmployeePayload, EmployeeRef, HiddenNumberField, SavedEmployee } from '@/hooks/use-employees';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { getDuplicateRecordDetails } from '@/lib/duplicate-error';
import { formErrorMessage, parseApiFieldErrors } from '@/lib/field-errors';
import { FIRST_EMPLOYEE_YEAR, yearProblem } from './typed-inputs';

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
  /** The whole reference, not only the id: the picker shows the name without having to find it in a list. */
  reportsTo: EmployeeRef | null;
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
  employeeCode: '',
  name: '',
  email: '',
  phone: '',
  dateOfBirth: '',
  gender: '',
  fatherOrHusbandName: '',
  fatherOrHusband: '',
  departmentId: '',
  designation: '',
  employmentType: 'FULL_TIME',
  joiningDate: '',
  exitDate: '',
  status: 'ACTIVE',
  reportsTo: null,
  shopId: '',
  payType: 'MONTHLY',
  basicSalary: '',
  bankAccountName: '',
  bankAccountNumber: '',
  bankIfsc: '',
  upiId: '',
  panNumber: '',
  uanNumber: '',
  esiNumber: '',
  aadhaarLast4: '',
  idProofType: '',
  idProofNumber: '',
  removed: [],
  emergencyContact: '',
  address: '',
  notes: '',
});

function stripOptional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Empty → null so an edit can clear an optional field (undefined is dropped). */
function clearable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

/** Needs the full record: a row of the list has no pay, bank, manager or address. */
export function formFromEmployee(e: Employee): EmployeeForm {
  return {
    ...emptyForm(),
    employeeCode: e.employeeCode ?? '',
    name: e.name ?? '',
    email: e.email ?? '',
    phone: e.phone ?? '',
    dateOfBirth: e.dateOfBirth ? String(e.dateOfBirth).slice(0, 10) : '',
    gender: e.gender ?? '',
    fatherOrHusbandName: e.fatherOrHusbandName ?? '',
    fatherOrHusband: e.fatherOrHusband ?? '',
    departmentId: e.department?.id ?? e.departmentId ?? '',
    designation: e.designation ?? '',
    employmentType: e.employmentType ?? 'FULL_TIME',
    joiningDate: e.joiningDate ? String(e.joiningDate).slice(0, 10) : '',
    exitDate: e.exitDate ? String(e.exitDate).slice(0, 10) : '',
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

export function employeePayload(form: EmployeeForm): EmployeePayload {
  return {
    employeeCode: stripOptional(form.employeeCode),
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
    basicSalary: form.basicSalary.trim() === '' ? null : Number(form.basicSalary),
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

/** What was typed so far, on the record as it stands now: somebody else has changed it since the form was opened. */
export function onNewerRecord(form: EmployeeForm, opened: Employee, now: Employee): EmployeeForm {
  const before = formFromEmployee(opened) as Record<string, unknown>;
  const typed = Object.entries(form).filter(([key, value]) => (key === 'removed' ? form.removed.length > 0 : value !== before[key]));
  return { ...formFromEmployee(now), ...Object.fromEntries(typed) };
}

const DATE_FIELDS = ['dateOfBirth', 'joiningDate', 'exitDate'] as const;

/** The date and number fields as the form names them. Their messages are short, or come from the server with its own name. */
export const CHECKED_FIELD_NAMES: Record<string, string> = {
  dateOfBirth: 'Date of birth',
  joiningDate: 'Joining date',
  exitDate: 'Last working day',
  basicSalary: 'Basic pay',
};

/**
 * What is wrong with the form before it is sent, by field. Dates are checked in the payload: a strange date that was
 * stored long ago must not stop someone from correcting a phone number.
 */
export function employeeFormErrors(form: EmployeeForm, payload: EmployeePayload, editing: boolean): Record<string, string> {
  const errors: Record<string, string> = {};
  if (!form.name.trim()) errors.name = 'Full name is required';
  // A new record left blank is numbered by the server; an existing one must keep a number.
  if (editing && !form.employeeCode.trim()) errors.employeeCode = 'Employee number is required';
  for (const field of DATE_FIELDS) {
    const date = payload[field];
    const problem = date ? yearProblem(date, FIRST_EMPLOYEE_YEAR) : '';
    if (problem) errors[field] = problem;
  }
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

/** The field that the server names in its refusal, as the form calls it. */
function refusedField(err: unknown): string | null {
  const field = (err as { response?: { data?: { error?: { details?: { field?: unknown } } } } } | null)?.response?.data?.error?.details?.field;
  if (field === 'managerId') return 'reportsToId';
  return typeof field === 'string' && (field in emptyForm() || field === 'reportsToId') ? field : null;
}

/** A refused save, as errors by field and one message for the banner. */
export function employeeSaveProblem(err: unknown): { fieldErrors: Record<string, string>; message: string } {
  const duplicate = getDuplicateRecordDetails(err);
  if (duplicate) {
    const owner = `${duplicate.recordName ?? 'another employee'}${duplicate.isArchived ? ' (archived)' : ''}`;
    const message = `This employee number is already used by ${owner}. Type another one.`;
    return { fieldErrors: { employeeCode: message }, message };
  }
  if (getApiErrorCode(err) === 'LAST_DAY_IN_PAST') {
    const message = getApiErrorMessage(err, 'The last working day is in the past. Clear it or choose a later one.');
    return { fieldErrors: { exitDate: message }, message };
  }
  if (getApiErrorCode(err) === 'DEPARTMENT_ARCHIVED') {
    const message = getApiErrorMessage(err, 'That department is in the archive. Choose another one.');
    return { fieldErrors: { departmentId: message }, message };
  }
  const refused = refusedField(err);
  if (refused) {
    const message = getApiErrorMessage(err, 'Could not save the employee');
    return { fieldErrors: { [refused]: message }, message };
  }
  // Such as "exitDate must not be before the joining date".
  const raw = getApiErrorMessage(err, '');
  const field = Object.keys(CHECKED_FIELD_NAMES).find((name) => raw.startsWith(`${name} `));
  if (field) {
    const message = CHECKED_FIELD_NAMES[field] + raw.slice(field.length);
    return { fieldErrors: { [field]: message }, message };
  }
  const fieldErrors = parseApiFieldErrors(err);
  return { fieldErrors, message: formErrorMessage(fieldErrors) || getApiErrorMessage(err, 'Could not save the employee') };
}

/** "Another Kumar is on record: EMP-00012", or null when nobody else has the name. */
export function sameNameMessage(saved: SavedEmployee | null | undefined): string | null {
  const others = saved?.sameNameAs ?? [];
  if (!saved || others.length === 0) return null;
  const codes = others.map((o) => (o.isActive ? o.employeeCode : `${o.employeeCode} (archived)`)).join(', ');
  return others.length === 1 ? `Another ${saved.name} is on record: ${codes}` : `Others named ${saved.name} are on record: ${codes}`;
}
