import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { EmployeeSecretKind, Prisma } from '@prisma/client';
import { refused } from '../hr-setup/refusals';
import { keyringFromEnv, openSecret, sealSecret, VaultUnavailableError, type SealedSecret } from '../secret-vault/vault-crypto';

/**
 * Bank account and ID numbers of staff. They are stored sealed (employee_secrets) and leave the API only through the
 * reveal route; every other answer shows the last four characters.
 */
export const SECRET_FIELDS = {
  bankAccountNumber: 'BANK_ACCOUNT', idProofNumber: 'ID_PROOF', panNumber: 'PAN', uanNumber: 'UAN', esiNumber: 'ESI_NUMBER', aadhaarLast4: 'AADHAAR_LAST4',
} as const satisfies Record<string, EmployeeSecretKind>;
export type SecretField = keyof typeof SECRET_FIELDS;
export const secretFields = Object.keys(SECRET_FIELDS) as SecretField[];

/** These were in a plain column of the employee before they were sealed. */
export const PLAIN_FIELDS = ['bankAccountNumber', 'idProofNumber'] as const satisfies SecretField[];
export type PlainField = (typeof PLAIN_FIELDS)[number];
export const isPlainField = (field: SecretField): field is PlainField => (PLAIN_FIELDS as readonly SecretField[]).includes(field);

const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;

/** What a number is called, and its usual form with what to say about another one. */
const NUMBERS: Record<SecretField, { label: string; form?: RegExp; say?: string }> = {
  bankAccountNumber: { label: 'Account number' },
  idProofNumber: { label: 'ID number' },
  panNumber: { label: 'PAN', form: PAN, say: 'A PAN has 5 letters, 4 digits and 1 letter, such as ABCDE1234F.' },
  uanNumber: { label: 'PF number', form: /^\d{12}$/, say: 'A PF number (UAN) has 12 digits.' },
  esiNumber: { label: 'ESI number', form: /^\d{10}$/, say: 'An ESI number has 10 digits.' },
  aadhaarLast4: { label: 'Aadhaar number', form: /^\d{4}$/, say: 'Type only the last four digits.' },
};
export const numberLabel = (field: SecretField) => NUMBERS[field].label;

type Tx = Prisma.TransactionClient;

const MASK = '••••';

export const maskNumber = (hint: string) => `${MASK} ${hint}`.trim();

/** The last characters to show: never the whole number, however short it is. */
export function hintOf(value: string): string {
  const shown = Math.min(4, Math.floor(value.length / 2));
  return shown ? value.slice(-shown) : '';
}

/** A number as every answer shows it. The four digits of Aadhaar are the end of a number already, so they are shown as they are. */
export const shownNumber = (field: SecretField, hint: string) => (field === 'aadhaarLast4' ? hint : maskNumber(hint));

export const isPan = (value: string) => PAN.test(value.toUpperCase());

/** 12 digits, however they are written: 1234-5678-9012 */
export const isFullAadhaar = (value: string) => /^\d{12}$/.test(value.replace(/[^A-Za-z0-9]/g, ''));

/** Part of what the seal is bound to, so a sealed number copied to another person or field does not open. */
const secretName = (employeeId: string, kind: EmployeeSecretKind) => `employee:${employeeId}:${kind}`;

/** A key problem must not look like a mistake of the person who types, and must not stop the rest of the API. */
function withKeys<T>(work: () => T): T {
  try {
    return work();
  } catch (error) {
    if (!(error instanceof VaultUnavailableError)) throw error;
    throw new ServiceUnavailableException('Bank and ID numbers cannot be saved or shown: encryption is not set up on the server.');
  }
}

/**
 * The typed number without spaces, or null to clear it. A masked one is refused: a page or desktop app from before the
 * masking sends back what it was shown, and would replace the real number.
 */
export function typedNumber(field: SecretField, value: string | null): string | null {
  const typed = value?.replace(/\s/g, '') ?? '';
  if (!typed) return null;
  const { label, form, say } = NUMBERS[field];
  if (form && say) {
    const number = typed.toUpperCase();
    if (!form.test(number)) throw refused(field, say);
    return number;
  }
  if (!/^[A-Za-z0-9/-]{4,30}$/.test(typed)) {
    throw new BadRequestException(`${label}: type the full number, 4 to 30 letters and digits. A hidden number cannot be saved.`);
  }
  return typed;
}

/** A number as it is stored: sealed, with the digits a page may show. */
export function sealedNumber(owner: { companyId: string; employeeId: string }, kind: EmployeeSecretKind, value: string) {
  const sealed = withKeys(() => sealSecret(keyringFromEnv(), owner.companyId, secretName(owner.employeeId, kind), value));
  return { ...owner, kind, hint: kind === 'AADHAAR_LAST4' ? value : hintOf(value), ...sealed };
}

export async function saveSecret(
  tx: Tx,
  owner: { companyId: string; employeeId: string },
  kind: EmployeeSecretKind,
  value: string | null,
): Promise<string | null> {
  const key = { employeeId_kind: { employeeId: owner.employeeId, kind } };
  if (value === null) {
    await tx.employeeSecret.deleteMany({ where: { employeeId: owner.employeeId, kind } });
    return null;
  }
  const row = sealedNumber(owner, kind, value);
  await tx.employeeSecret.upsert({ where: key, create: row, update: row });
  return row.hint;
}

export const openEmployeeSecret = (row: SealedSecret & { companyId: string; employeeId: string; kind: EmployeeSecretKind }) =>
  withKeys(() => openSecret(keyringFromEnv(), row.companyId, secretName(row.employeeId, row.kind), row));

/** The binding name of a stored row, for the key rotation. */
export const secretNameOf = (row: { employeeId: string; kind: EmployeeSecretKind }) => secretName(row.employeeId, row.kind);
