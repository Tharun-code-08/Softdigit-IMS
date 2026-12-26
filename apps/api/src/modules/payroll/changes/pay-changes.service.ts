import { ConflictException, Injectable } from '@nestjs/common';
import { AuditAction, type HrPayChange, type Prisma } from '@prisma/client';
import { HrOffice, hrRefusal, type HrRules } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { runSerializableTxWithRetry } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyTimeZone, companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { bringPersonUpToDate, enterAccount, loadLines, opener } from '../../employees/account-store';
import { accountChanges, accountOn } from '../../employees/bank-accounts';
import { type HrActor, type HrChange, recordHrChange } from '../../employees/hr-history';
import { BankYes } from '../../hr-notice/bank-yes.service';
import { changeAccounts } from '../accounts/account-changes';
import { checkPay, checkPayEnd, getComponent, type PayChanger, writePay, writePayEnd } from '../pay-line-changes';
import { endedChanges, paySetChanges } from '../pay-line-writes';
import { formatDay } from '../pay-lines';
import { dropNotices, factsOf, NO_NUMBERS } from './pay-changes';
import type { PayChangesDto } from './pay-changes.dto';
import { waitingChanges } from './pay-changes.view';

type Tx = Prisma.TransactionClient;

const decidedAlready = () => new ConflictException({ message: 'This is decided already, or a newer change took its place. Load the page again.', code: 'CHANGE_DECIDED' });

const lookAgain = () => new ConflictException({ message: 'Other pay of this person changed since you opened the page. Load it again and look once more.', code: 'CHANGE_LOOKS_DIFFERENT' });

/** The changes of pay and accounts that wait for the Owner, and the yes or no. */
@Injectable()
export class PayChangesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
    private readonly bankYes: BankYes,
  ) {}

  async list(user: RequestUser): Promise<PayChangesDto> {
    await this.ownerRules(user);
    return { waiting: await waitingChanges(this.prisma, requireCompanyId(user)) };
  }

  /**
   * The change is made now, by the same rules as one that counts at once. When one of them refuses it, it goes on waiting. `seen`:
   * of the change as the Owner saw it, because what else it does to the pay depends on the day and on the other lines.
   */
  async confirm(user: RequestUser, id: string, seen: string | null): Promise<PayChangesDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.ownerRules(user);
    const needsYes = await this.bankYes.isNeeded(companyId);
    const waiting = await this.prisma.hrPayChange.findFirst({ where: { id, companyId, state: 'WAITING' }, select: { kind: true, employeeId: true } });
    if (!waiting) throw decidedAlready();
    // As before every change of an account, and in a transaction of its own, so that it stays when the change is refused.
    if (isAccount(waiting)) await bringPersonUpToDate(this.prisma, { companyId, employeeId: waiting.employeeId });
    const change = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const [asked] = await waitingChanges(tx, companyId, id);
      if (asked?.seen && asked.seen !== seen) throw lookAgain();
      const change = await decide(tx, user, id, { state: 'CONFIRMED' });
      if (isAccount(change)) await this.confirmAccount(tx, user, rules, change, needsYes);
      else await confirmPay(tx, user, rules, change);
      return change;
    });
    await this.log(user, change, 'CONFIRMED');
    return this.list(user);
  }

  async refuse(user: RequestUser, id: string, reason: string): Promise<PayChangesDto> {
    await this.ownerRules(user);
    const change = await runSerializableTxWithRetry(this.prisma, async (tx) => {
      const change = await decide(tx, user, id, { state: 'REFUSED', decisionReason: reason });
      await recordHrChange(tx, user, { action: isAccount(change) ? 'BANK_CHANGE_REFUSED' : 'PAY_CHANGE_REFUSED', employeeId: change.employeeId, changes: await askedChanges(tx, change), reason });
      return change;
    });
    await this.log(user, change, 'REFUSED');
    return this.list(user);
  }

  /** One whose first day has passed starts today. */
  private async confirmAccount(tx: Tx, user: RequestUser, rules: HrRules, change: HrPayChange, needsYes: boolean): Promise<void> {
    const { companyId, employeeId, kind } = change;
    const way = kind as 'BANK' | 'UPI';
    const facts = factsOf(change);
    await changeAccounts(tx, { companyId, employeeId }, { user, rules, actor: askerOf(change), version: undefined }, async ({ who, lines, today, by }) => {
      const from = change.day < today ? today : change.day;
      const changes = accountChanges(accountOn(lines, way, from), facts, opener(who));
      if (!changes.length) return null;
      if (needsYes && (facts.sealed || facts.upiId)) await this.bankYes.assertGiven(tx, companyId, employeeId);
      await enterAccount(tx, who, { way, from, facts, confirmedById: user.id }, today, by);
      return { action: 'BANK_ACCOUNT_SET', changes: [...changes, { field: 'from', from: null, to: formatDay(from) }, { field: 'confirmedBy', to: user.id }] };
    });
  }

  private async ownerRules(user: RequestUser): Promise<HrRules> {
    const rules = await this.hrOffice.rulesFor(user);
    if (!rules.isOwner) throw hrRefusal('OWNER_ONLY', 'Only the Owner decides about changes of pay and accounts.');
    return rules;
  }

  /** What was decided, never the amount, the account or the reason: those are in the HR history only. */
  private log(user: RequestUser, { id, kind }: HrPayChange, state: 'CONFIRMED' | 'REFUSED') {
    return this.audit.logRequired({ companyId: requireCompanyId(user), userId: user.id, action: AuditAction.UPDATE, entityType: 'HR_PAY_CHANGE', entityId: id, newValues: { event: state, kind } });
  }
}

const isAccount = ({ kind }: Pick<HrPayChange, 'kind'>) => kind === 'BANK' || kind === 'UPI';
/** Who asked made the change. Somebody can ask only with an HR role in the company. */
const askerOf = ({ companyId, askedById }: HrPayChange): HrActor => ({ id: askedById, companyId, isHr: true });

/** Marks a change as decided, and answers it as it waited, with its number. Of two decisions at once one finds nothing. */
async function decide(tx: Tx, user: RequestUser, id: string, data: { state: 'CONFIRMED' } | { state: 'REFUSED'; decisionReason: string }): Promise<HrPayChange> {
  const where = { id, companyId: requireCompanyId(user), state: 'WAITING' } as const;
  const change = await tx.hrPayChange.findFirst({ where });
  const { count } = await tx.hrPayChange.updateMany({ where, data: { ...data, decidedById: user.id, decidedAt: new Date(), ...NO_NUMBERS } });
  if (!change || !count) throw decidedAlready();
  await dropNotices(tx, [change]);
  return change;
}

async function confirmPay(tx: Tx, user: RequestUser, rules: HrRules, change: HrPayChange): Promise<void> {
  const { companyId, employeeId, componentId, lineId, day, payType } = change;
  const reason = change.reason ?? undefined;
  const changer: PayChanger = { user, rules, hasNewPayroll: true };
  const writer = { ...changer, actor: askerOf(change), confirmedById: user.id };
  if (change.kind === 'PAY_END') {
    const sent = { lineId: lineId!, lastDay: day, reason };
    return writePayEnd(tx, writer, sent, await checkPayEnd(tx, changer, sent));
  }
  const sent = { employeeId, componentId: componentId!, unit: change.unit!, amount: change.amount!, effectiveFrom: day, reason };
  const checked = await checkPay(tx, changer, sent);
  // As it was when somebody asked: the person can be paid in another way since.
  await writePay(tx, writer, sent, { ...checked, payType: payType! }, await companyTimeZone(tx, companyId));
}

/** What was asked for, as the history says it. */
async function askedChanges(tx: Tx, change: HrPayChange): Promise<HrChange[]> {
  const { companyId, employeeId, componentId, lineId, day } = change;
  if (isAccount(change)) {
    const who = { companyId, employeeId };
    const today = await companyToday(tx, companyId);
    const before = accountOn(await loadLines(tx, who), change.kind as 'BANK' | 'UPI', day < today ? today : day);
    return [...accountChanges(before, factsOf(change), opener(who)), { field: 'from', from: null, to: formatDay(day) }];
  }
  const component = await getComponent(tx, companyId, componentId!);
  if (change.kind === 'PAY_SET') return paySetChanges(component, { unit: change.unit!, amount: change.amount!, payType: change.payType!, effectiveFrom: day, lastDay: null });
  const line = await tx.employeeSalaryStructureLine.findUniqueOrThrow({ where: { id: lineId! } });
  return endedChanges({ ...line, component }, day).changes;
}
