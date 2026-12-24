import { createHash, createHmac, randomInt, timingSafeEqual } from 'crypto';
import { EmployeeStatus } from '@prisma/client';
import { toE164 } from '../otp/phone';

/** How an employee gets into the HR app: the rules shared by HR's side (staff-logins) and the sign-in side (auth). */

export const INVITATION_TTL_MS = 72 * 3600_000;
export const HR_CODE_TTL_MS = 10 * 60_000;
export const HR_CODE_MAX_ATTEMPTS = 5;

/** How a login was joined: an SMS code, HR's code, or an account the person already had. */
export type JoinedBy = 'SMS' | 'HR_CODE' | 'ACCOUNT';

/** No live HR code. */
export const NO_HR_CODE = { codeHash: null, codeExpiresAt: null, codeAttempts: 0 } as const;

/** The number as a sign-in uses it, or null. India only, like the SMS route. */
export function indianMobile(raw: string | null | undefined): string | null {
  const phone = toE164(raw ?? '');
  return phone?.startsWith('+91') ? phone : null;
}

export const newHrCode = () => String(randomInt(0, 1_000_000)).padStart(6, '0');

/** What the QR code beside the digits holds. The start tells the phone app that a picture is one of these; it never changes. */
export const hrCodeQrText = (code: string) => `softdigit-hr-code:${code}`;

/** Keyed, so the short code cannot be read back from the table; bound to its row. */
export function hashHrCode(secret: string, staffLoginId: string, code: string): string {
  const key = createHash('sha256').update(`staff-login-code:${secret}`).digest();
  return createHmac('sha256', key).update(`${staffLoginId}:${code}`).digest('hex');
}

export function sameHash(a: string, b: string): boolean {
  const [left, right] = [Buffer.from(a), Buffer.from(b)];
  return left.length === right.length && timingSafeEqual(left, right);
}

/** Whether the employee still works here and still has the number the invitation went to. */
export function worksWithNumber(employee: { isActive: boolean; status: EmployeeStatus; phone: string | null }, phoneE164: string): boolean {
  return employee.isActive && employee.status !== EmployeeStatus.EXITED && indianMobile(employee.phone) === phoneE164;
}
