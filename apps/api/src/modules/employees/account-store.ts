import type { HrAccountWay, HrBankAccount, Prisma } from '@prisma/client';
import { lockEmployee } from '../../common/auth/staff-phones';
import { companyToday } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import type { By } from '../hr-job/job-state';
import { byEmployee, type Who } from '../hr-job/job-store';
import { nextStep, recordAccounts, type AccountFacts, type AccountLine, type Sealed } from './bank-accounts';
import { openEmployeeSecret, saveSealed } from './employee-secrets';

type Tx = Prisma.TransactionClient;
type Db = Pick<Tx, 'employee' | 'hrBankAccount'>;
/** An account from a day on. `applied`: the record has it already. */
type NewLine = { way: HrAccountWay; validFrom: Date; applied: boolean; facts: AccountFacts };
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
export async function enterAccount(tx: Tx, who: Who, { way, from, facts }: { way: HrAccountWay; from: Date; facts: AccountFacts }, today: Date, by: By): Promise<void> {
  // One from the same day that has not started never will. Left behind, it would come back when this one is taken back.
  await tx.hrBankAccount.deleteMany({ where: { ...who, way, validFrom: from, applied: false } });
  await addLine(tx, who, { way, validFrom: from, applied: false, facts }, by);
  await bringAccountsUpToDate(tx, who, today, by);
}

async function addLine(tx: Tx, who: Who, { way, validFrom, applied, facts: { holder, ifsc, upiId, sealed } }: NewLine, { id, now }: By): Promise<void> {
  const sameDay = (await loadLines(tx, who)).filter((line) => line.way === way && line.validFrom?.getTime() === validFrom.getTime());
  // Later than all of that day, whatever the clock says: of these the one entered last counts.
  const enteredAt = new Date(Math.max(now.getTime(), ...sameDay.map((line) => line.enteredAt.getTime() + 1)));
  await tx.hrBankAccount.create({ data: { ...who, way, validFrom, holder, ifsc, upiId, ...sealed, applied, enteredById: id, enteredAt } });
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
