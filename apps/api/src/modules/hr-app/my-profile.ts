import type { Prisma } from '@prisma/client';
import { indianMobile } from '../../common/auth/staff-login';
import { maskPhone } from '../../common/otp/phone';
import type { AccountLine } from '../employees/bank-accounts';
import { hintOf, maskNumber } from '../employees/employee-secrets';
import type { MyProfileDto } from './my-profile.dto';

/** Of the sealed numbers only their last characters. */
export const PROFILE = {
  employeeCode: true, name: true, designation: true, joiningDate: true, phone: true, email: true, address: true,
  bankAccountNumber: true,
  shop: { select: { shopName: true } },
  department: { select: { name: true } },
  reportsTo: { select: { name: true } },
  user: { select: { phoneE164: true } },
  secrets: { where: { kind: { in: ['PAN', 'BANK_ACCOUNT'] } }, select: { kind: true, hint: true } },
} satisfies Prisma.EmployeeSelect;
type Row = Prisma.EmployeeGetPayload<{ select: typeof PROFILE }>;

const entered = (text: string | null) => text?.trim() || null;

/** "+91 ••••• •4321" */
export const shownPhone = (phoneE164: string) => maskPhone(phoneE164).replace(/^(\+91)(.{5})/, '$1 $2 ');

/** "as•••@example.com". Of a short name nothing: "hr•••" would be all of it. */
function shownEmail(email: string): string {
  const at = email.lastIndexOf('@');
  return at < 0 ? '•••' : `${at > 2 ? email.slice(0, 2) : ''}•••${email.slice(at)}`;
}

/** The number that signs in; until there is one, the number that HR entered. */
function mobileOf({ phone, user }: Row): string | null {
  const mobile = user?.phoneE164 ?? indianMobile(phone);
  if (mobile) return shownPhone(mobile);
  const digits = phone?.replace(/\D/g, '');
  return digits ? maskNumber(hintOf(digits)) : null;
}

/** `account`: the bank account that holds today, or null when only the record says one. */
export function profileOf(row: Row, account: Pick<AccountLine, 'sealed' | 'applied'> | null = null): MyProfileDto {
  const email = entered(row.email);
  const sealedNumber = (kind: 'PAN' | 'BANK_ACCOUNT') => {
    const hint = row.secrets.find((one) => one.kind === kind)?.hint;
    return hint ? maskNumber(hint) : null;
  };
  // A plain number, as an older server writes it, is newer than the sealed one.
  const onRecord = row.bankAccountNumber ? maskNumber(hintOf(row.bankAccountNumber)) : sealedNumber('BANK_ACCOUNT');
  // Its day has come, and the hourly job has not brought it into the record yet.
  const onTheWay = account && !account.applied ? account : null;
  return {
    code: row.employeeCode, name: row.name, designation: entered(row.designation),
    shop: row.shop?.shopName ?? null, department: row.department?.name ?? null, manager: row.reportsTo?.name ?? null,
    joiningDate: row.joiningDate?.toISOString().slice(0, 10) ?? null,
    mobile: mobileOf(row), email: email && shownEmail(email), address: entered(row.address),
    pan: sealedNumber('PAN'),
    bankAccount: onTheWay ? onTheWay.sealed && maskNumber(onTheWay.sealed.hint) : onRecord,
  };
}
