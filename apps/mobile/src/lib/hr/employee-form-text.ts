import type { EmployeeForm } from '@/lib/hr/employee-form';

/** The words of the form of a staff record: the website's features/hr/employees/EmployeeFormPage and NumberField. */
export const EMPLOYEE_LABELS: Record<Exclude<keyof EmployeeForm, 'removed'>, string> = {
  name: 'Full name',
  employeeCode: 'Employee number',
  email: 'Email',
  phone: 'Phone',
  dateOfBirth: 'Date of birth',
  gender: 'Gender',
  fatherOrHusbandName: "Father's or husband's name",
  fatherOrHusband: 'Father or husband',
  emergencyContact: 'Emergency contact',
  address: 'Address',
  payType: 'Pay basis',
  basicSalary: 'Basic pay',
  bankAccountName: 'Bank account holder',
  bankAccountNumber: 'Account number',
  bankIfsc: 'IFSC code',
  upiId: 'UPI id',
  panNumber: 'PAN',
  uanNumber: 'PF number (UAN)',
  esiNumber: 'ESI number',
  aadhaarLast4: 'Aadhaar, last four digits',
  idProofType: 'Another ID',
  idProofNumber: 'ID number',
  departmentId: 'Department',
  designation: 'Designation',
  employmentType: 'Employment type',
  shopId: 'Work location',
  reportsTo: 'Reports to',
  status: 'Status',
  joiningDate: 'Joining date',
  exitDate: 'Last working day',
  notes: 'Notes',
};

export const FORM_TEXT = {
  intro: 'Only the full name is required. The rest can be filled in later.',
  ownNumber: 'Leave it empty to number automatically.',
  ownerPhone: 'Only the Owner can change this number.',
  appPhone: 'The phone app opens with this number.',
  relative: 'For payslips and registers.',
  salaryTab: 'What is paid is set on the tab Salary of the person.',
  basicPay: 'For your records. Payroll pays what is set under Payroll, Pay structures.',
  bankLater: 'Save the employee first. Then enter the account on the tab Bank and pay.',
  yesMissing: 'This person has not said yes to the bank text of the privacy notice. They answer in the phone app, or you record "Signed on paper" under Login and phones. Then the account can be entered here.',
  yesLater: 'Save the employee first. They say yes to the bank text of the privacy notice, in the phone app or on paper, and then the account can be entered.',
  bankGoes: 'The saved bank details are removed when you save.',
  bankStays: 'Bank details from before are saved and stay in use.',
  removeBank: 'Remove the bank details',
  keepBank: 'Keep the bank details',
  aadhaar: 'Never the whole number.',
  numberGoes: 'The saved number is removed when you save.',
  removeNumber: 'Remove the saved number',
  keepNumber: 'Keep the saved number',
  manager: 'The manager, if any.',
  todayIsSaved: 'Left empty, today is saved, and pay runs until then.',
  leaving: 'For staff leaving the company.',
};
/** In this app the tab is a page of its own, which opens from under the sentence. */
export const BANK_ELSEWHERE = 'The bank account is changed under Bank and pay, from its own day.';
export const JOB_ELSEWHERE = 'Shop, department, designation, manager, joining day and last day are changed under Job history, each from its own day.';
export const savedNumberText = (saved: string) => `Saved: ${saved}. Type a new number to replace it.`;
