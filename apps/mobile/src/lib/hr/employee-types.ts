import type { PersonRef } from '@/lib/hr/people';

/** A staff record as the server sends it (the website's hooks/use-employees). Days are YYYY-MM-DD, some with a time behind them that says nothing. */
export type EmployeeStatus = 'ACTIVE' | 'ON_NOTICE' | 'EXITED';
export type EmploymentType = 'FULL_TIME' | 'PART_TIME' | 'CONTRACT' | 'INTERN';

export type Employee = PersonRef & {
  email?: string | null;
  phone?: string | null;
  dateOfBirth?: string | null;
  gender?: string | null;
  /** The two go together. Missing from an older server, like the numbers below and the version. */
  fatherOrHusbandName?: string | null;
  fatherOrHusband?: 'FATHER' | 'HUSBAND' | null;
  address?: string | null;
  emergencyContact?: string | null;
  /** Masked, like the bank account. */
  panNumber?: string | null;
  uanNumber?: string | null;
  esiNumber?: string | null;
  /** Never more than these four digits, so they are shown as they are. */
  aadhaarLast4?: string | null;
  /** Another ID, such as a passport. */
  idProofType?: string | null;
  idProofNumber?: string | null;
  /** The other ID is a whole Aadhaar number from before they were refused. */
  hasFullAadhaar?: boolean;
  departmentId?: string | null;
  department?: { id: string; name: string } | null;
  designation?: string | null;
  employmentType?: EmploymentType;
  joiningDate?: string | null;
  exitDate?: string | null;
  status?: EmployeeStatus;
  reportsToId?: string | null;
  reportsTo?: PersonRef | null;
  shopId?: string | null;
  shop?: { id: string; shopName: string } | null;
  userId?: string | null;
  /** The linked login. The email is null for a login of the phone app, which has none. */
  user?: { id: string; name: string; email: string | null } | null;
  payType?: 'MONTHLY' | 'HOURLY';
  basicSalary?: string | null;
  bankAccountName?: string | null;
  /** Masked: only the last characters. Missing, like the other pay and bank fields, without the right to see it. */
  bankAccountNumber?: string | null;
  bankIfsc?: string | null;
  upiId?: string | null;
  notes?: string | null;
  isActive: boolean;
  /** Goes up with every change of the record. A form sends the one it was opened with. */
  version?: number;
  /** Only the Owner sees the pay, bank details and ID numbers, and changes the number and the login. Missing for people who see no pay. */
  payHidden?: boolean;
};

/** The numbers that are saved encrypted and shown masked. */
export type HiddenNumberField = 'bankAccountNumber' | 'panNumber' | 'uanNumber' | 'esiNumber' | 'idProofNumber';

/** A saved record, with the other people of the same name. Two may share a name; HR is only told. */
export type SavedEmployee = Employee & {
  sameNameAs?: (PersonRef & { isActive: boolean })[];
  /** Everything else is saved, and the bank details wait for the Owner. */
  bankWaits?: boolean;
};

export type EmployeePayload = Omit<Partial<Employee>, 'basicSalary'> & { basicSalary?: number | null };

/** The last three are missing from an older server. `people` work here today and have it. */
export type Department = { id: string; name: string; isActive: boolean; code?: string | null; version?: number; people?: number };
