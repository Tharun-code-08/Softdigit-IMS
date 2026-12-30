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
/** So long after the release with nothing final, the Owner is told. */
const STALE_MS = DAY_MS;
/** So long without a usable answer about what may have been sent, it is taken for being at the bank: the Owner can then say what happened. */
const NO_ANSWER_MS = 60 * 60_000;
const UNKNOWN = 'The bank does not know this payment. Check your bank statement, then say what happened.';
const NO_ANSWER = 'The bank has not answered about this. Check your bank statement, then say what happened.';
const UNREADABLE = 'The account number cannot be read any more. Check your bank statement, then say what happened.';
const REFUSED_AGAIN = 'The bank refused it when it was sent a second time. Check your bank statement, then say what happened.';
const UNFINISHED = ['QUEUED', 'SENDING', 'AT_BANK', 'AWAITING_APPROVAL'];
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
    if (!connection) return;
    const connector = this.connectors.of(connection.bank);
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
    for (const attempt of mine) {
      if (UNFINISHED.includes(attempt.state) && !attempt.staleToldAt && now.getTime() - attempt.queuedAt.getTime() > STALE_MS) await this.results.stale(attempt.id, actorOf(companyId, attempt.release.releasedById), now);
    }
    const isOn = !!connector && connection.isOn && connection.testedAt !== null && (await this.flags.isEnabled(companyId, 'hr-bank-pay'));
    // Given back before anything that could fail: what was never sent does not wait for a bank.
    if (!isOn) {
      for (const attempt of mine.filter(({ state }) => state === 'QUEUED')) {
        await this.results.refused(attempt.id, actorOf(companyId, attempt.release.releasedById), { message: 'Paying from the bank was switched off before this was sent.' }, ['QUEUED'], now);
      }
    }
    const watched = mine.filter(({ state }) => state === 'REJECTED');
    const asked = mine.filter(({ state }) => state !== 'QUEUED' && state !== 'REJECTED');
    const queued = isOn ? mine.filter(({ state }) => state === 'QUEUED') : [];
    if (!connector || !(watched.length || asked.length || queued.length)) return this.giveUp([...asked, ...watched], now);
    let login: BankLogin;
    try {
      login = loginOf(connection);
    } catch (error) {
      this.logger.error(`The bank connection of company ${companyId} did not open: ${error instanceof Error ? error.message : String(error)}`);
      return this.giveUp([...asked, ...watched], now);
    }
    const turn: Turn = { connector, connection, login, isOn, now };
    const all = await this.prisma.hrBankAttempt.findMany({ where: { companyId, reference: { in: mine.map(({ reference }) => reference) } } });
    const others: Others = ({ id, reference }) => all.filter((one) => one.reference === reference && one.id !== id);

    const fresh: AttemptWithRelease[] = [];
    for (const attempt of queued) {
      // Written down as on its way before the bank hears of it.
      const { count } = await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: 'QUEUED' }, data: { state: 'SENDING', sentAt: now } });
      if (!count) continue;
      const sending = { ...attempt, state: 'SENDING' as const, sentAt: now };
      // A reference that was with the bank before: what it holds is asked first.
      (others(attempt).some(({ sentAt }) => sentAt) ? asked : fresh).push(sending);
    }
    await this.send(turn, fresh, others);
    await this.ask(turn, asked, others);
    await this.watch(turn, watched, others);
  }

  /**
   * What cannot be asked about. After a while it stops waiting: what may have been sent is taken for being at the bank, so that the Owner can
   * say what happened, and what was only still listened for is left. A row left open would keep the account of the company from being changed.
   */
  private async giveUp(attempts: readonly AttemptWithRelease[], now: Date): Promise<void> {
    const isOlder = (since: Date | null, than: number) => !!since && now.getTime() - since.getTime() > than;
    for (const attempt of attempts) {
      const { id, state, sentAt, answeredAt, paidAt } = attempt;
      if ((state === 'SENDING' && isOlder(sentAt, NO_ANSWER_MS)) || (state === 'AWAITING_APPROVAL' && isOlder(answeredAt, DAY_MS))) {
        await this.wait(attempt, 'AT_BANK', { message: NO_ANSWER }, now);
      } else if (isOlder(state === 'PAID' ? paidAt : state === 'REJECTED' ? answeredAt : null, WATCH_DAYS * DAY_MS)) {
        await this.prisma.hrBankAttempt.updateMany({ where: { id, state }, data: { nextCheckAt: null } });
      }
    }
  }

  /** What the Owner said the bank did not pay, and what it says of that for some days. */
  private async watch({ connector, login, now }: Turn, attempts: AttemptWithRelease[], others: Others): Promise<void> {
    for (let i = 0; i < attempts.length; i += connector.maxPerRequest) {
      const part = attempts.slice(i, i + connector.maxPerRequest);
      const answers = await connector.status(login, part.map(({ reference }) => reference)).catch((error: unknown) => {
        this.logger.warn(`The bank did not answer: ${error instanceof Error ? error.message : String(error)}`);
        return null;
      });
      for (const attempt of part) {
        const held = answers?.get(attempt.reference);
        const verdict = held && verdictOf(held, oldOf(others(attempt)));
        const theirs = { id: attempt.id, state: 'REJECTED' as const, byHand: true };
        if (verdict?.is === 'PAID') {
          const { paidOn, bankRef } = verdict.answer!;
          await this.results.paidAfterAll(attempt.id, actorOf(attempt.companyId, attempt.release.releasedById), { paidOn, bankRef }, now);
        }
        const isOver = verdict?.is === 'RETURNED' || now.getTime() - attempt.answeredAt!.getTime() >= WATCH_DAYS * DAY_MS;
        await this.prisma.hrBankAttempt.updateMany({ where: theirs, data: { nextCheckAt: isOver ? null : new Date(now.getTime() + DAY_MS) } });
      }
    }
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
      // Never given back when the bank may hold it already.
      else if (attempt.resentAt) await this.wait(attempt, 'AT_BANK', { message: UNREADABLE }, now);
      else if (attempt.sentAt?.getTime() === now.getTime() && !others(attempt).some(mayBeHeld)) {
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
        if (!held) {
          await this.giveUp([attempt], now);
          continue;
        }
        const verdict = verdictOf(held, oldOf(others(attempt)));
        if (verdict.is !== 'NOT_KNOWN' || attempt.state === 'PAID') {
          await this.follow(turn, attempt, verdict);
          continue;
        }
        // The bank holds nothing under the reference. It is sent only when that cannot pay twice.
        const first = Math.min(...[attempt, ...others(attempt)].flatMap(({ sentAt }) => (sentAt ? [sentAt.getTime()] : [])));
        const isRecovery = attempt.sentAt?.getTime() !== now.getTime();
        const isSafe = !(isRecovery || others(attempt).some(mayBeHeld)) || (connector.refusesDuplicates && now.getTime() - first <= connector.resendWithinMs);
        if (attempt.state !== 'SENDING' || !isOn || !isSafe) {
          await this.wait(attempt, 'AT_BANK', { message: UNKNOWN }, now);
        } else if (!(isRecovery || others(attempt).some(mayBeHeld))) {
          again.push(attempt);
        } else {
          // Written down before it goes a second time: from now on no refusal of it settles anything by itself.
          const { count } = await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: 'SENDING' }, data: { resentAt: now } });
          if (count) again.push({ ...attempt, resentAt: now });
        }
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
      // Paid by the word of the Owner: the bank's own is still heard. Not once it was sent twice, where a refusal may be of the second alone.
      if (attempt.byHand && is === 'REJECTED' && !attempt.resentAt) return this.results.disputed(attempt.id, user, says, now);
      // Once the bank has said paid, only "it came back" changes anything.
      const isOver = now.getTime() - attempt.paidAt!.getTime() >= WATCH_DAYS * DAY_MS;
      await this.prisma.hrBankAttempt.updateMany({ where: { id: attempt.id, state: 'PAID' }, data: { nextCheckAt: isOver ? null : new Date(now.getTime() + DAY_MS), ...(attempt.byHand && is === 'PAID' && { byHand: false }) } });
    } else if (is === 'PAID') {
      await this.results.paid(attempt.id, user, says, OPEN_STATES, now);
    } else if (is === 'REJECTED') {
      if (attempt.resentAt) await this.wait(attempt, 'AT_BANK', { code: says.code, message: REFUSED_AGAIN }, now);
      else await this.results.refused(attempt.id, user, says, OPEN_STATES, now);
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
