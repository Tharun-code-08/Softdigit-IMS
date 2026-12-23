import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import type { EmployeeSecretKind, Prisma } from '@prisma/client';
import { keyringFromEnv, openSecret, sealSecret, VaultUnavailableError, type SealedSecret } from '../secret-vault/vault-crypto';

/**
 * Bank account and ID numbers of staff. They are stored sealed (employee_secrets) and leave the API only through the
 * reveal route; every other answer shows the last four characters.
 */
export const SECRET_FIELDS = { bankAccountNumber: 'BANK_ACCOUNT', idProofNumber: 'ID_PROOF' } as const satisfies Record<string, EmployeeSecretKind>;
export type SecretField = keyof typeof SECRET_FIELDS;

type Tx = Prisma.TransactionClient;

const MASK = '••••';

export const maskNumber = (hint: string) => `${MASK} ${hint}`.trim();

/** The last characters to show: never the whole number, however short it is. */
export function hintOf(value: string): string {
  const shown = Math.min(4, Math.floor(value.length / 2));
  return shown ? value.slice(-shown) : '';
}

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
export function typedNumber(label: string, value: string | null): string | null {
  const typed = value?.replace(/\s/g, '') ?? '';
  if (!typed) return null;
  if (!/^[A-Za-z0-9/-]{4,30}$/.test(typed)) {
    throw new BadRequestException(`${label}: type the full number, 4 to 30 letters and digits. A hidden number cannot be saved.`);
  }
  return typed;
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
  const sealed = withKeys(() => sealSecret(keyringFromEnv(), owner.companyId, secretName(owner.employeeId, kind), value));
  const hint = hintOf(value);
  await tx.employeeSecret.upsert({ where: key, create: { ...owner, kind, hint, ...sealed }, update: { hint, ...sealed } });
  return hint;
}

export const openEmployeeSecret = (row: SealedSecret & { companyId: string; employeeId: string; kind: EmployeeSecretKind }) =>
  withKeys(() => openSecret(keyringFromEnv(), row.companyId, secretName(row.employeeId, row.kind), row));

/** The binding name of a stored row, for the key rotation. */
export const secretNameOf = (row: { employeeId: string; kind: EmployeeSecretKind }) => secretName(row.employeeId, row.kind);
