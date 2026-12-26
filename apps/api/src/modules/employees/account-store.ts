import type { HrAccountWay, HrBankAccount, Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import { companyToday } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import type { By } from '../hr-job/job-state';
import { byEmployee, type Who } from '../hr-job/job-store';
import { accountChanges, nextStep, recordAccounts, type AccountFacts, type AccountLine, type Sealed } from './bank-accounts';
import { noVaultKey, openEmployeeSecret, saveSealed, sealedNumber, typedNumber } from './employee-secrets';
import type { HrChange } from './hr-history';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'employee' | 'hrBankAccount'>;
/** An account from a day on. `applied`: the record has it already. */
type NewLine = { way: HrAccountWay; validFrom: Date; applied: boolean; facts: AccountFacts; confirmedById?: string };
/** Does a piece of work that may fail, and says whether it was done. */
type Attempt = (what: string, work: () => Promise<unknown>) => Promise<boolean>;

const KIND = 'BANK_ACCOUNT';
const WAYS = ['BANK', 'UPI'] as const satisfies HrAccountWay[];
const RECORD = {
  id: true, bankAccountName: true, bankAccountNumber: true, bankIfsc: true, upiId: true,
  secrets: { where: { kind: KIND }, select: { kind: true, hint: true, kekId: true, wrappedKey: true, ciphertext: true } },
} satisfies Prisma.EmployeeSelect;

/** Opens the account numbers of one person. */
export const opener = (who: Who) => (sealed: Sealed) => openEmployeeSecret({ ...sealed, ...who, kind: KIND });

/** The four columns of a seal are filled together, or none of them. */
const lineOf = ({ hint, kekId, wrappedKey, ciphertext, ...line }: HrBankAccount): AccountLine & { enteredById: string | null } =>
  ({ ...line, sealed: ciphertext === null ? null : ({ hint, kekId, wrappedKey, ciphertext } as Sealed) });

export const loadLines = async (db: Pick<Db, 'hrBankAccount'>, { companyId, employeeId }: Who) => (await db.hrBankAccount.findMany({ where: { companyId, employeeId } })).map(lineOf);

/** The lines of many people at once. Somebody without any is not in it. */
export async function loadLinesOf(db: Pick<Db, 'hrBankAccount'>, companyId: string, employeeIds: string[]): Promise<Map<string, AccountLine[]>> {
  const lines = byEmployee(await db.hrBankAccount.findMany({ where: { companyId, employeeId: { in: employeeIds } } }));
  return new Map([...lines].map(([employeeId, theirs]) => [employeeId, theirs.map(lineOf)]));
}

/**
 * Makes the lines of one person and their record say the same today, with the person locked: what has started goes into the
 * record, and what somebody wrote only into the record becomes a line from today. `by` is who wrote it. Answers how many
 * lines that were.
 */
export async function bringAccountsUpToDate(tx: Tx, who: Who, today: Date, by: By): Promise<number> {
  const record = recordAccounts(await tx.employee.findUniqueOrThrow({ where: { id: who.employeeId }, select: RECORD }));
  const lines = await loadLines(tx, who);
  let added = 0;
  for (const way of WAYS) {
    const step = nextStep(lines, way, record[way], today, opener(who));
    if (step.do === 'COPY') await copyToRecord(tx, who, step.line, today);
    if (step.do === 'SEAL') await tx.hrBankAccount.update({ where: { id: step.line.id }, data: { ...record[way]?.sealed } });
    if (step.do === 'ADD') {
      await addLine(tx, who, { way, validFrom: today, applied: true, facts: record[way]! }, by);
      added += 1;
    }
  }
  return added;
}

/** The first lines of somebody who is just added. Looking for others would make people who are added at once wait for each other. */
export async function addFirstAccounts(tx: Tx, who: Who, today: Date, { id, now }: By): Promise<void> {
  const record = recordAccounts(await tx.employee.findUniqueOrThrow({ where: { id: who.employeeId }, select: RECORD }));
  await tx.hrBankAccount.createMany({ data: WAYS.flatMap((way) => {
    const { sealed, ...facts } = record[way]!;
    return sealed || Object.values(facts).some(Boolean) ? [{ ...who, way, validFrom: today, ...facts, ...sealed, applied: true, enteredById: id, enteredAt: now }] : [];
  }) });
}

/** As bringAccountsUpToDate, in a transaction of its own, which locks the person. */
export const bringPersonUpToDate = (prisma: PrismaService, who: Who, now = new Date()): Promise<number> => prisma.$transaction(async (tx) => {
  if (!(await lockEmployee(tx, who.companyId, who.employeeId))) return 0;
  return bringAccountsUpToDate(tx, who, await companyToday(tx, who.companyId, now), { id: null, now });
});

/** Enters an account from a day on, with the person locked and up to date. One from today goes into the record at once. */
export async function enterAccount(tx: Tx, who: Who, { way, from, facts, confirmedById }: { way: HrAccountWay; from: Date; facts: AccountFacts; confirmedById?: string }, today: Date, by: By): Promise<void> {
  // One from the same day that has not started never will. Left behind, it would come back when this one is taken back.
  await tx.hrBankAccount.deleteMany({ where: { ...who, way, validFrom: from, applied: false } });
  await addLine(tx, who, { way, validFrom: from, applied: false, facts, confirmedById }, by);
  await bringAccountsUpToDate(tx, who, today, by);
}

async function addLine(tx: Tx, who: Who, { way, validFrom, applied, facts: { holder, ifsc, upiId, sealed }, confirmedById }: NewLine, { id, now }: By): Promise<void> {
  const sameDay = (await loadLines(tx, who)).filter((line) => line.way === way && line.validFrom?.getTime() === validFrom.getTime());
  // Later than all of that day, whatever the clock says: of these the one entered last counts.
  const enteredAt = new Date(Math.max(now.getTime(), ...sameDay.map((line) => line.enteredAt.getTime() + 1)));
  await tx.hrBankAccount.create({ data: { ...who, way, validFrom, holder, ifsc, upiId, ...sealed, applied, enteredById: id, enteredAt, confirmedById } });
}

async function copyToRecord(tx: Tx, who: Who, { way, holder, ifsc, upiId, sealed }: AccountLine, today: Date): Promise<void> {
  const data = way === 'UPI' ? { upiId } : { bankAccountName: holder, bankIfsc: ifsc, bankAccountNumber: null };
  // A page that still shows the account before must not change this one.
  await tx.employee.update({ where: { id: who.employeeId }, data: { ...data, recordVersion: { increment: 1 } }, select: { id: true } });
  if (way === 'BANK') await saveSealed(tx, who, KIND, sealed);
  // With earlier ones, if the server was down on their days.
  await tx.hrBankAccount.updateMany({ where: { ...who, way, applied: false, validFrom: { lte: today } }, data: { applied: true } });
  // The record had one of a later day if the clocks of the company were set back. Its day comes again.
  await tx.hrBankAccount.updateMany({ where: { ...who, way, applied: true, validFrom: { gt: today } }, data: { applied: false } });
}

/** Bank details as somebody sent them for the record. A field that is left out stays as it is. */
export type SentAccounts = { bankAccountName?: string | null; bankAccountNumber?: string | null; bankIfsc?: string | null; upiId?: string | null };

/** What the record of a person would say after such a change, for each way that would be another one, with the person locked. */
export async function accountsAfter(tx: Tx, who: Who, sent: SentAccounts): Promise<{ way: HrAccountWay; facts: AccountFacts; changes: HrChange[] }[]> {
  const before = recordAccounts(await tx.employee.findUniqueOrThrow({ where: { id: who.employeeId }, select: RECORD }));
  // The number still stands in the plain column, and without a key it cannot be sealed.
  if (!before.BANK) throw noVaultKey();
  const { BANK, UPI } = before;
  const or = (value: string | null | undefined, now: string | null) => (value === undefined ? now : value || null);
  const number = sent.bankAccountNumber === undefined ? undefined : typedNumber('bankAccountNumber', sent.bankAccountNumber);
  const { hint, kekId, wrappedKey, ciphertext } = number ? sealedNumber(who, KIND, number) : ({} as Sealed);
  const after = {
    BANK: { holder: or(sent.bankAccountName, BANK.holder), ifsc: or(sent.bankIfsc?.toUpperCase() ?? sent.bankIfsc, BANK.ifsc), upiId: null, sealed: number === undefined ? BANK.sealed : number && { hint, kekId, wrappedKey, ciphertext } },
    UPI: { ...UPI!, upiId: or(sent.upiId, UPI!.upiId) },
  };
  return WAYS.flatMap((way) => {
    const facts = after[way] as AccountFacts;
    const changes = accountChanges(before[way], facts, opener(who));
    return changes.length ? [{ way, facts, changes }] : [];
  });
}

/** Whose lines and record do not say the same. Without a lock: whoever is found is read again under one. */
async function whoIsDue(db: Db, companyId: string, today: Date): Promise<string[]> {
  const [people, lines] = [await db.employee.findMany({ where: { companyId }, select: RECORD }), await db.hrBankAccount.findMany({ where: { companyId } })];
  const linesOf = byEmployee(lines);
  const isDue = ({ id: employeeId, ...person }: (typeof people)[number]) => {
    const [record, theirs] = [recordAccounts(person), (linesOf.get(employeeId) ?? []).map(lineOf)];
    return WAYS.some((way) => nextStep(theirs, way, record[way], today, opener({ companyId, employeeId })).do !== 'NOTHING');
  };
  return people.filter(isDue).map(({ id }) => id);
}

/** Brings everybody in a company up to date, and answers how many lines were added from the records. Without `attempt` the first failure stops it. */
export async function bringCompanyAccounts(prisma: PrismaService, companyId: string, now: Date, attempt: Attempt = async (_, work) => { await work(); return true; }): Promise<number> {
  const today = await companyToday(prisma, companyId, now);
  let added = 0;
  for (const employeeId of await whoIsDue(prisma, companyId, today)) {
    await attempt(`The bank account of employee ${employeeId}`, async () => { added += await bringPersonUpToDate(prisma, { companyId, employeeId }, now); });
  }
  return added;
}
