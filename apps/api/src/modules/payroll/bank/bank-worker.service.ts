import { Injectable, Logger } from '@nestjs/common';
import type { HrBankAttempt, HrBankConnection } from '@prisma/client';
import { TenantContext } from '../../../common/tenant/tenant-context';
import { FeatureFlagsService } from '../../../common/workflow-engine/ops/feature-flags.service';
import { PrismaService } from '../../../prisma/prisma.service';
import { loadLinesOf, opener } from '../../employees/account-store';
import { money } from '../statutory/pay-view';
import { loginOf } from './bank-connection.service';
import { actorOf, type AttemptWithRelease, BankResults, DAY_MS, WATCH_DAYS } from './bank-results';
import { BankConnectors } from './banks';
import type { BankConnector, BankLogin, BankOrder } from './connector';
import { verdictOf, type Verdict } from './verdict';

const EVERY_MS = 5 * 60_000;
const SLOW_MS = 60 * 60_000;
const AT_ONCE = 2_000;
const UNKNOWN = 'The bank does not know this payment. Check your bank statement, then say what happened.';
const OPEN_STATES = ['SENDING', 'AT_BANK', 'AWAITING_APPROVAL'] as const;

type Turn = { connector: BankConnector; connection: HrBankConnection; login: BankLogin; isOn: boolean; now: Date };
/** Of each reference, the other instructions that were given with it. */
type Others = (attempt: HrBankAttempt) => HrBankAttempt[];

/**
 * Sends what was released and asks the bank what became of it. A row says SENDING before the bank hears of it, so that a server that stops
 * in between asks first and does not send blindly. Whatever is sent a second time goes with the same reference, and only to a bank that
 * refuses it when it has it already.
 */
@Injectable()
export class BankWorker {
  private readonly logger = new Logger(BankWorker.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly flags: FeatureFlagsService,
    private readonly connectors: BankConnectors,
    private readonly results: BankResults,
  ) {}

  async run(now = new Date()): Promise<void> {
    // To find the companies. The rest runs as each one of them.
    const due = await TenantContext.runWithSystemAccess(() => this.prisma.hrBankAttempt.findMany({ where: { nextCheckAt: { lte: now } }, distinct: ['companyId'], select: { companyId: true } }));
    for (const { companyId } of due) {
      await TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await this.ofCompany(companyId, now))
        .catch((error: unknown) => this.logger.error(`Bank payments of company ${companyId}: ${error instanceof Error ? error.message : String(error)}`));
    }
  }

  private async ofCompany(companyId: string, now: Date): Promise<void> {
    const connection = await this.prisma.hrBankConnection.findUnique({ where: { companyId } });
    const connector = connection && this.connectors.of(connection.bank);
    if (!connection || !connector) return;
    const due = await this.prisma.hrBankAttempt.findMany({
      where: { companyId, nextCheckAt: { lte: now } }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }], take: AT_ONCE, include: { release: { select: { releasedById: true, releasedAt: true, bank: true } } },
    });
    // Each is taken by moving its time on: of two workers at once one finds it moved.
    const mine: AttemptWithRelease[] = [];
    for (const attempt of due) {
      const next = new Date(now.getTime() + (now.getTime() - attempt.queuedAt.getTime() > DAY_MS ? SLOW_MS : EVERY_MS));
      const { count } = await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: attempt.state, nextCheckAt: attempt.nextCheckAt }, data: { nextCheckAt: next } });
      // What another bank was asked for cannot be asked of this one. The connection cannot be changed while such a row is open.
      if (count && attempt.release.bank === connection.bank) mine.push(attempt);
    }
    if (!mine.length) return;
    const isOn = connection.isOn && connection.testedAt !== null && (await this.flags.isEnabled(companyId, 'hr-bank-pay'));
    const turn: Turn = { connector, connection, login: loginOf(connection), isOn, now };
    const all = await this.prisma.hrBankAttempt.findMany({ where: { companyId, reference: { in: mine.map(({ reference }) => reference) } } });
    const others: Others = ({ id, reference }) => all.filter((one) => one.reference === reference && one.id !== id);

    const asked = mine.filter(({ state }) => state !== 'QUEUED');
    const fresh: AttemptWithRelease[] = [];
    for (const attempt of mine.filter(({ state }) => state === 'QUEUED')) {
      if (!isOn) {
        await this.results.refused(attempt.id, actorOf(companyId, attempt.release.releasedById), { message: 'Paying from the bank was switched off before this was sent.' }, ['QUEUED'], now);
        continue;
      }
      // Written down as on its way before the bank hears of it.
      const { count } = await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: 'QUEUED' }, data: { state: 'SENDING', sentAt: now } });
      if (!count) continue;
      const sending = { ...attempt, state: 'SENDING' as const, sentAt: now };
      // A reference that was with the bank before: what it holds is asked first.
      (others(attempt).some(({ sentAt }) => sentAt) ? asked : fresh).push(sending);
    }
    await this.send(turn, fresh, others);
    await this.ask(turn, asked, others);
  }

  private async send(turn: Turn, attempts: AttemptWithRelease[], others: Others): Promise<void> {
    if (!attempts.length) return;
    const { connector, login, now } = turn;
    const companyId = attempts[0].companyId;
    const accounts = await loadLinesOf(this.prisma, companyId, attempts.map(({ employeeId }) => employeeId));
    const ready: { attempt: AttemptWithRelease; order: BankOrder }[] = [];
    for (const attempt of attempts) {
      const line = accounts.get(attempt.employeeId)?.find(({ id }) => id === attempt.bankAccountId);
      let account: string | null = null;
      try {
        account = line?.sealed ? opener({ companyId, employeeId: attempt.employeeId })(line.sealed) : null;
      } catch (error) {
        this.logger.error(`An account number of company ${companyId} did not open: ${error instanceof Error ? error.message : String(error)}`);
      }
      if (account && line?.holder && line.ifsc) ready.push({ attempt, order: { reference: attempt.reference, amount: money(attempt.amount), holder: line.holder, account, ifsc: line.ifsc } });
      // Never of one that the bank may hold already.
      else if (!others(attempt).some(mayBeHeld)) {
        await this.results.refused(attempt.id, actorOf(companyId, attempt.release.releasedById), { message: 'The account number cannot be read. Enter the account again.' }, ['SENDING'], now);
      }
    }
    for (let i = 0; i < ready.length; i += connector.maxPerRequest) {
      const part = ready.slice(i, i + connector.maxPerRequest);
      // Without an answer the rows stay SENDING, and the bank is asked at the next turn.
      const answers = await connector.send(login, part.map(({ order }) => order)).catch((error: unknown) => {
        this.logger.warn(`The bank did not answer: ${error instanceof Error ? error.message : String(error)}`);
        return new Map();
      });
      for (const { attempt } of part) {
        const answer = answers.get(attempt.reference);
        if (answer) await this.follow(turn, attempt, verdictOf([answer], oldOf(others(attempt))));
      }
    }
  }

  private async ask(turn: Turn, attempts: AttemptWithRelease[], others: Others): Promise<void> {
    const { connector, login, isOn, now } = turn;
    const again: AttemptWithRelease[] = [];
    for (let i = 0; i < attempts.length; i += connector.maxPerRequest) {
      const part = attempts.slice(i, i + connector.maxPerRequest);
      const answers = await connector.status(login, part.map(({ reference }) => reference)).catch((error: unknown) => {
        this.logger.warn(`The bank did not answer: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      for (const attempt of part) {
        const held = answers?.get(attempt.reference);
        if (!held) continue;
        const verdict = verdictOf(held, oldOf(others(attempt)));
        if (verdict.is !== 'NOT_KNOWN' || attempt.state === 'PAID') {
          await this.follow(turn, attempt, verdict);
          continue;
        }
        // The bank holds nothing under the reference. It is sent only when that cannot pay twice.
        const first = Math.min(...[attempt, ...others(attempt)].flatMap(({ sentAt }) => (sentAt ? [sentAt.getTime()] : [])));
        const isRecovery = attempt.sentAt?.getTime() !== now.getTime();
        const isSafe = !(isRecovery || others(attempt).some(mayBeHeld)) || (connector.refusesDuplicates && now.getTime() - first <= connector.resendWithinMs);
        if (attempt.state === 'SENDING' && isOn && isSafe) again.push(attempt);
        else await this.wait(attempt, 'AT_BANK', { message: UNKNOWN }, now);
      }
    }
    await this.send(turn, again, others);
  }

  private async follow({ now }: Turn, attempt: AttemptWithRelease, { is, answer }: Verdict): Promise<void> {
    const user = actorOf(attempt.companyId, attempt.release.releasedById);
    const says = { paidOn: answer?.paidOn, bankRef: answer?.bankRef, entryId: answer?.entryId, code: answer?.code, message: answer?.message };
    if (is === 'RETURNED') {
      await this.results.returned(attempt.id, user, says, [...OPEN_STATES, 'PAID'], now);
    } else if (attempt.state === 'PAID') {
      // Once paid only "it came back" changes anything.
      if (now.getTime() - attempt.paidAt!.getTime() >= WATCH_DAYS * DAY_MS) await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: 'PAID' }, data: { nextCheckAt: null } });
      else await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: 'PAID' }, data: { nextCheckAt: new Date(now.getTime() + DAY_MS) } });
    } else if (is === 'PAID') {
      await this.results.paid(attempt.id, user, says, OPEN_STATES, now);
    } else if (is === 'REJECTED') {
      await this.results.refused(attempt.id, user, says, OPEN_STATES, now);
    } else if (is !== 'NOT_KNOWN') {
      await this.wait(attempt, is, says, now);
    }
  }

  /** Still with the bank. */
  private async wait(attempt: AttemptWithRelease, state: 'AT_BANK' | 'AWAITING_APPROVAL', { bankRef, code, message }: { bankRef?: string; code?: string; message?: string }, now: Date): Promise<void> {
    await this.prisma.hrBankAttempt.updateMany({
      where: { id: attempt.id, state: attempt.state }, data: { state, answeredAt: now, bankRef: bankRef?.slice(0, 100), code: code?.slice(0, 40) ?? null, message: message?.slice(0, 500) ?? null },
    });
  }
}

/** The bank may have it: it was handed over, and the bank itself has not refused it. */
const mayBeHeld = ({ sentAt, state, entryId }: HrBankAttempt): boolean => sentAt !== null && !(state === 'REJECTED' && entryId !== null);
/** What rejected an earlier instruction says nothing of this one. */
const oldOf = (others: readonly HrBankAttempt[]): ReadonlySet<string> => new Set(others.flatMap(({ state, entryId }) => (state === 'REJECTED' && entryId ? [entryId] : [])));
