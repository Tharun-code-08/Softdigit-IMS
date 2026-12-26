import { ConflictException, NotFoundException } from '@nestjs/common';
import { AuditAction, type HrEsiCoverKind, type HrPfCoverKind, type HrPersonStatutory, type Prisma } from '@prisma/client';
import { assertPayShown } from '../../../common/auth/hidden-pay';
import { isOwnerOrHr, type HrOffice, type HrRules } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { lockEmployee } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import type { PrismaService } from '../../../prisma/prisma.service';
import type { AuditService } from '../../audit/audit.service';
import { changedFields, recordHrChange, type CoverAction, type FactsAction, type HrChange } from '../../employees/hr-history';
import { assertUnchanged } from '../../hr-setup/changed-meanwhile';
import { refused } from '../../hr-setup/refusals';
import { formatDay, parseDay } from '../pay-lines';
import { checkedPayMonth, monthsLater, monthStart, monthText } from '../pay-months';
import { seesOwnersRuns } from '../run/whose-month';
import { loadCoverFacts, monthAsked, openFor, ownRunsTook, type PayCompany, type PayPerson, taxCompanyOf, taxPersonOf } from './cover-facts';
import { checkedEsi, checkedPf, coverSpan, esiIn, openCovers, pfIn, type SentEsi, type SentPf } from './covers';
import { checkedTaxChoice, halfYearTax, isSettled, moveThatStays, takenFor, type TaxChoice } from './professional-tax';
import { loadTaxFacts } from './tax-facts';
import { decidableHalfYears, keptMove, type ViewedPerson } from './tax-view';

type Tx = Prisma.TransactionClient;

type PersonNow = { person: PayPerson; company: PayCompany; today: Date };
/** `ownerOnly`: nobody but the Owner ever reads it. */
type Line = { action: CoverAction | FactsAction; changes: HrChange[]; reason?: string; ownerOnly?: boolean };
type PersonChange = { lines: Line[]; facts?: Partial<Pick<HrPersonStatutory, 'disabilityFrom' | 'notPaidFrom' | 'notPaidReason' | 'ptFreeReason' | 'maternityPaidBy' | 'maternitySaidOn'>> };
/** Changes something about one person and says what. Null: nothing, and then nothing is written. */
export type PersonWork = (tx: Tx, now: PersonNow) => Promise<PersonChange | null>;

/** Whatever other rights somebody has. */
export const assertMayDecide = (rules: HrRules): void => rules.assertMayChangePeople('Only the Owner and HR decide about PF and ESI.');

/** Whether somebody decides about this person, so that the website offers nothing that would be refused. */
export const mayDecide = (user: RequestUser, rules: HrRules, person: Pick<PayPerson, 'id' | 'userId'>): boolean =>
  isOwnerOrHr(user) && holdsPermission(user.permissions ?? [], 'payroll:manage') && !rules.isOwn(person);

/**
 * Every decision about PF and ESI and every fact goes through here: they share one version for each person, so a page that was
 * opened before any of them is refused. Everything that a decision depends on is read inside. Answers what was
 * written: nothing when nothing changed.
 */
export async function changePerson(
  { prisma, hrOffice }: { prisma: PrismaService; hrOffice: HrOffice }, user: RequestUser, employeeId: string, version: number, work: PersonWork,
): Promise<Line['action'][]> {
  const companyId = requireCompanyId(user);
  const rules = await hrOffice.rulesFor(user);
  assertMayDecide(rules);
  return runSerializableTxWithRetry(prisma, async (tx) => {
    const employee = await lockEmployee(tx, companyId, employeeId);
    if (!employee) throw new NotFoundException('Employee not found');
    assertPayShown(user, employee);
    rules.assertNotOwn(employee);
    const { company, people: [person] } = await loadCoverFacts(tx, companyId, [employeeId]);
    await assertUnchanged(tx, version, person.statutory);
    const change = await work(tx, { person, company, today: await companyToday(tx, companyId) });
    if (!change) return [];
    const row = { ...change.facts, changedById: user.id, changedAt: new Date() };
    await tx.hrPersonStatutory.upsert({ where: { employeeId }, create: { ...row, employeeId, companyId, version: 1 }, update: { ...row, version: { increment: 1 } } });
    for (const line of change.lines) await recordHrChange(tx, user, { ...line, employeeId });
    return change.lines.map(({ action }) => action);
  });
}

/**
 * After a change was written. The general audit log says only that something was decided about PF, and not about whom. ESI and
 * the facts of a person are for the Owner and HR alone, so they stand in the history and not here.
 */
export async function logDecided(audit: AuditService, user: RequestUser, written: Line['action'][]): Promise<void> {
  if (!written.includes('PAY_PF_SET')) return;
  const companyId = requireCompanyId(user);
  await audit.logRequired({ companyId, userId: user.id, action: AuditAction.UPDATE, entityType: 'PAY_COVERS', entityId: companyId, newValues: { event: 'PF_DECIDED' } });
}

/** Not before the first month of the new payroll, and not before the person joins. */
export const personMonth = (field: string, month: string, { person, company, today }: PersonNow): Date => checkedPayMonth(field, month, today, company.firstMonth, person.joiningDate);

const byNow = (user: RequestUser) => ({ enteredById: user.id, enteredAt: new Date() });

/** Stores a decision about PF. A second one for the same month takes the place of the first. */
export async function decidePf(tx: Tx, user: RequestUser, now: PersonNow, { month: sentMonth, ...sent }: SentPf & { month: string }): Promise<Line> {
  const { person: { id: employeeId, pf }, person, company } = now;
  const month = personMonth('month', sentMonth, now);
  const before = pfIn(pf, month);
  const line = checkedPf(person, company, month, sent);
  const row = { ...line, reason: sent.reason, ...byNow(user) };
  await tx.hrPfCover.upsert({ where: { employeeId_month: { employeeId, month } }, create: { ...row, companyId: requireCompanyId(user), employeeId, month }, update: row });
  return {
    action: 'PAY_PF_SET', reason: sent.reason ?? undefined,
    changes: [{ field: 'month', to: monthText(month) }, { field: 'pfCover', from: before?.cover, to: line.cover }, ...changedFields(before ?? {}, line, ['employeeOn', 'employerOn'])],
  };
}

/** The same for ESI. */
export async function decideEsi(tx: Tx, user: RequestUser, now: PersonNow, { month: sentMonth, ...sent }: SentEsi & { month: string }): Promise<Line> {
  const { person: { id: employeeId, esi }, person, company } = now;
  const month = personMonth('month', sentMonth, now);
  const before = esiIn(esi, month);
  const line = checkedEsi(person, company, month, sent);
  const row = { ...line, reason: sent.reason, ...byNow(user) };
  await tx.hrEsiCover.upsert({ where: { employeeId_month: { employeeId, month } }, create: { ...row, companyId: requireCompanyId(user), employeeId, month }, update: row });
  return {
    action: 'PAY_ESI_SET', reason: sent.reason ?? undefined,
    changes: [{ field: 'month', to: monthText(month) }, { field: 'esiCover', from: before?.cover, to: line.cover }, ...changedFields(before ?? {}, line, ['until'])],
  };
}

/** The professional tax of the person, as a page sees it that asks for a month, or for none. */
async function taxNow(tx: Tx, user: RequestUser, { person, company, today }: PersonNow, month: Date) {
  const taxes = await loadTaxFacts(tx, requireCompanyId(user), monthsLater(today, -1), { employeeIds: [person.id] });
  const taxed = { person: taxPersonOf(person, taxes), company: taxCompanyOf(company, taxes, month) };
  // A rest is one of the amounts of the place less what was taken, and everybody who reads pay knows these amounts. While the pay is
  // hidden as well: it can be shown again before an own run takes the rest.
  const isRest = (halfYear: Date, amount: number | null) => ownRunsTook(person, taxes, halfYear).gt(0) && !!takenFor(taxed.person, taxed.company, halfYear)?.lt(amount ?? 0);
  return { ...taxed, isRest };
}

/** Of a half-year that is in the hands of the Owner. Before anything else is said of it. */
function assertMayChoose(user: RequestUser, person: ViewedPerson, halfYear: Date): void {
  if (isSettled(person, halfYear) && !seesOwnersRuns(user)) throw new ConflictException({ message: 'Ask the Owner.', code: 'OWNER_DECIDES' });
}

/** Stores what was decided about professional tax for a half-year, or takes it away. Null: nothing is different. `month`: the first one, while there is no start. */
export async function decideTax(tx: Tx, user: RequestUser, now: PersonNow, { halfYear: sentHalfYear, month, notBefore, reason, amount, confirmsRest }: { halfYear: string; month?: string; amount: number | null; notBefore: string | null; reason: string | null; confirmsRest?: boolean }): Promise<Line | null> {
  const from = monthAsked(openFor(user, now.person), month, now.today);
  const { person, company, isRest } = await taxNow(tx, user, now, from);
  const halfYear = parseDay(sentHalfYear);
  assertMayChoose(user, person, halfYear);
  const isKnown = person.isFree || decidableHalfYears(person, company, coverSpan(from, now.today), now.today, seesOwnersRuns(user)).some((one) => one.halfYear.getTime() === halfYear.getTime());
  if (!isKnown) throw refused('halfYear', 'Choose a half-year from the list.');
  const stays = notBefore === null ? moveThatStays(person, company, halfYear, now.today) : null;
  // Only the move is taken back then, and nobody has to give the amount and the reason again.
  const before = stays && person.choices.find((one) => one.halfYear.getTime() === halfYear.getTime());
  const why = reason ?? (before ? before.reason : null);
  const chosen = checkedTaxChoice(person, company, halfYear, { amount: amount ?? (before ? before.amount : null), reason: why, notBefore: notBefore === null ? stays : monthStart(notBefore) }, now.today);
  if (!confirmsRest && isRest(halfYear, chosen?.amount ?? null)) throw refused('confirmsRest', 'HR and the Accountant can work out from the rest what your own run took. Confirm that you have read this.');
  return storeTax(tx, user, person, halfYear, chosen, why);
}

async function storeTax(tx: Tx, user: RequestUser, person: ViewedPerson & Pick<PayPerson, 'payHiddenAt'>, halfYear: Date, chosen: Omit<TaxChoice, 'halfYear'> | null, reason: string | null): Promise<Line | null> {
  const before = person.choices.find((one) => one.halfYear.getTime() === halfYear.getTime());
  // What the Owner decides for an own run, or about what one took, stays with the Owner, also once the pay is shown again.
  const byOwner = seesOwnersRuns(user) && (person.payHiddenAt !== null || isSettled(person, halfYear));
  const isSame = !!chosen && !!before && before.byOwner === byOwner && chosen.amount === before.amount && chosen.proposed === before.proposed && chosen.notBefore?.getTime() === before.notBefore?.getTime() && reason === before.reason;
  if (isSame) return null;
  const where = { employeeId_halfYear: { employeeId: person.id, halfYear } };
  if (!chosen) {
    if (!before) return null;
    await tx.hrPtChoice.delete({ where });
  } else {
    const row = { ...chosen, reason, byOwner, ...byNow(user) };
    await tx.hrPtChoice.upsert({ where, create: { ...row, companyId: requireCompanyId(user), employeeId: person.id, halfYear }, update: row });
  }
  const factsOf = (choice: Omit<TaxChoice, 'halfYear'> | null | undefined) => ({ professionalTax: choice?.amount, notBefore: choice?.notBefore && monthText(choice.notBefore) });
  const changes = changedFields(factsOf(before), factsOf(chosen), ['professionalTax', 'notBefore']);
  return { action: 'PAY_TAX_SET', reason: reason ?? undefined, ownerOnly: byOwner, changes: [{ field: 'halfYear', to: formatDay(halfYear) }, ...changes] };
}

/** The amount has to be the one that was shown, and still the one that waits for a yes. */
async function acceptTax(tx: Tx, user: RequestUser, now: PersonNow, { halfYear: shown, amount, month }: NonNullable<Accepted['tax']>): Promise<Line | null> {
  const halfYear = parseDay(shown);
  const { person, company, isRest } = await taxNow(tx, user, now, monthAsked(openFor(user, now.person), month, now.today));
  assertMayChoose(user, person, halfYear);
  const tax = halfYearTax(person, company, halfYear);
  if (tax?.open !== 'CONFIRM' || tax.proposal !== amount) throw new ConflictException('The amount is another one now. Look again.');
  // Only the Owner gets this far with one.
  if (isRest(halfYear, amount)) throw new ConflictException('Your own run took a part of it. Choose the amount on the tab Salary.');
  const { notBefore, reason } = keptMove(person, company, halfYear, now.today) ?? { notBefore: null, reason: null };
  return storeTax(tx, user, person, halfYear, checkedTaxChoice(person, company, halfYear, { amount, notBefore, reason }, now.today), reason);
}

/** What was shown to HR as proposed. */
export type Accepted = { pf: { month: string; cover: HrPfCoverKind } | null; esi: { month: string; cover: HrEsiCoverKind; until: string | null } | null; tax?: { halfYear: string; amount: number; month?: string } | null };

/** Takes proposals as they were shown. Pay has no version, so each is worked out again and has to be the same. */
export async function acceptProposals(tx: Tx, user: RequestUser, now: PersonNow, { pf, esi, tax }: Accepted): Promise<PersonChange | null> {
  const openIn = (sentMonth: string) => {
    const month = personMonth('month', sentMonth, now);
    return openCovers(now.person, now.company, month, month);
  };
  const isSamePf = !pf || openIn(pf.month).pf?.cover === pf.cover;
  const openEsi = esi && openIn(esi.month).esi;
  const isSameEsi = !esi || (openEsi?.cover === esi.cover && (openEsi.until && formatDay(openEsi.until)) === esi.until);
  if (!isSamePf || !isSameEsi) {
    throw new ConflictException('Something else is proposed now. Load the list again.');
  }
  const lines = [pf && (await decidePf(tx, user, now, { ...pf, reason: null })), esi && (await decideEsi(tx, user, now, { month: esi.month, cover: esi.cover, reason: null })), tax && (await acceptTax(tx, user, now, tax))].filter((line): line is Line => !!line);
  return lines.length ? { lines } : null;
}
