import type { HrAccountWay, HrPayChange, PayLineUnit, PayType, Prisma } from '@prisma/client';
import { type HrOffice, hrRefusal } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import type { PrismaService } from '../../../prisma/prisma.service';
import { opener } from '../../employees/account-store';
import { type AccountFacts, isSameAccount, type Sealed } from '../../employees/bank-accounts';
import { type HrChange, recordHrChange } from '../../employees/hr-history';
import { type RuleLine, ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';

type Tx = Prisma.TransactionClient;

/** Whether the setting makes a change wait on this day. The Owner never waits for the Owner. */
export const mustWait = (rules: readonly RuleLine[], today: Date, isOwner: boolean): boolean => !isOwner && ruleOn(rules, 'PAYROLL_APPROVAL', today) === 'OWNER_ALL';

/**
 * What happens with a change of pay or of an account by this person: it counts at once, it waits for the Owner, or only the
 * Owner can make it, because nobody can say yes while the new payroll is switched off. Ask before a transaction starts: the
 * switch is read outside it.
 */
export async function waitsForOwner(db: PrismaService, office: HrOffice, user: RequestUser): Promise<'COUNTS' | 'WAITS' | 'OWNER_ONLY'> {
  const companyId = requireCompanyId(user);
  const { isOwner } = await office.rulesFor(user);
  if (!mustWait(await loadCompanyRules(db, companyId), await companyToday(db, companyId), isOwner)) return 'COUNTS';
  return (await office.has(companyId, 'hr-payroll')) ? 'WAITS' : 'OWNER_ONLY';
}

export const onlyOwnerNow = () => hrRefusal('OWNER_ONLY', 'The new payroll is switched off at the moment. Until then only the Owner can change this.');

/** `day`: the first one, and for PAY_END the last one. `changes`: as the history would say it if it counted at once. */
export type NewPayChange = { employeeId: string; day: Date; reason: string | null; changes: HrChange[] } & (
  | { kind: 'PAY_SET'; componentId: string; unit: PayLineUnit; amount: Prisma.Decimal; payType: PayType }
  | { kind: 'PAY_END'; componentId: string; lineId: string }
  | { kind: HrAccountWay; facts: AccountFacts }
);
/** One change waits for each part of a person, and one for each way to be paid. Without a person: a part of everybody. */
type Of = { employeeId: string; way: HrAccountWay } | { employeeId?: string; componentId: string };

/**
 * Stores a change that waits, in place of the one that waits for the same part or way. The same one again
 * writes nothing. In a serializable transaction or with the person locked, so that two at the same moment come one after the other.
 */
export async function askOwner(tx: Tx, user: RequestUser, { employeeId, day, reason, changes, ...change }: NewPayChange): Promise<void> {
  const who = { companyId: requireCompanyId(user), employeeId };
  const isAccount = 'facts' in change;
  const of: Of = isAccount ? { employeeId, way: change.kind } : { employeeId, componentId: change.componentId };
  const before = await tx.hrPayChange.findFirst({ where: waiting(who.companyId, of) });
  const facts = isAccount ? change.facts : NO_ACCOUNT;
  const asked = isAccount ? { kind: change.kind, day, reason } : { ...change, day, reason };
  if (before && inWriting(before) === inWriting(asked) && isSameAccount(factsOf(before), facts, opener(who))) return;

  await endWaiting(tx, of, user);
  const { sealed, ...account } = facts;
  const isNone = isAccount && !sealed && Object.values(account).every((value) => !value);
  const { id: historyId } = await recordHrChange(tx, user, { action: isAccount ? 'BANK_CHANGE_ASKED' : 'PAY_CHANGE_ASKED', employeeId, changes, reason: reason ?? undefined });
  await tx.hrPayChange.create({ data: { ...who, ...asked, ...account, ...sealed, isNone, askedById: user.id, askedAt: new Date(), historyId } });
}

/**
 * Ends what waits for a part or a way, because a newer change takes its place. Otherwise the older one could still be confirmed
 * over it. Answers what it ended, as it waited.
 */
export async function endWaiting(tx: Tx, of: Of, by: RequestUser): Promise<HrPayChange[]> {
  const ended = await tx.hrPayChange.findMany({ where: waiting(requireCompanyId(by), of) });
  if (!ended.length) return [];
  await tx.hrPayChange.updateMany({ where: { id: { in: ended.map(({ id }) => id) }, state: 'WAITING' }, data: { state: 'REPLACED', decidedById: by.id, decidedAt: new Date(), ...NO_NUMBERS } });
  await dropNotices(tx, ended);
  return ended;
}

/** Nobody is told any more that a change waits once it is decided. What was told or emailed before stays. */
export const dropNotices = (tx: Tx, decided: Pick<HrPayChange, 'historyId'>[]) => tx.hrOwnerAlert.deleteMany({ where: { historyId: { in: decided.map(({ historyId }) => historyId) }, mailedAt: null } });

const waiting = (companyId: string, of: Of) => ({ companyId, employeeId: of.employeeId, state: 'WAITING', ...('way' in of ? { kind: of.way } : { componentId: of.componentId }) }) satisfies Prisma.HrPayChangeWhereInput;

const NO_ACCOUNT: AccountFacts = { holder: null, ifsc: null, upiId: null, sealed: null };
/** Account numbers and UPI IDs are kept only while a change waits. */
export const NO_NUMBERS = { hint: null, kekId: null, wrappedKey: null, ciphertext: null, upiId: null };

export const factsOf = ({ holder, ifsc, upiId, hint, kekId, wrappedKey, ciphertext }: HrPayChange): AccountFacts =>
  ({ holder, ifsc, upiId, sealed: ciphertext === null ? null : ({ hint, kekId, wrappedKey, ciphertext } as Sealed) });

/** Everything but the account, to compare two. */
const inWriting = ({ kind, day, reason, lineId = null, unit = null, amount = null, payType = null }: Pick<HrPayChange, 'kind' | 'day' | 'reason'> & Partial<Pick<HrPayChange, 'lineId' | 'unit' | 'amount' | 'payType'>>): string =>
  JSON.stringify([kind, day, reason, lineId, unit, amount?.toFixed(2), payType]);
