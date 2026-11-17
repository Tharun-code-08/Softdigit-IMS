import { BadRequestException, NotFoundException } from '@nestjs/common';
import { paymentsBetween } from '@/common/integrations/razorpay/razorpay-payments';
import { RAZORPAY_STATEMENT_ACTION, refundsBetween, settlementsBetween } from '@/common/integrations/razorpay/razorpay-settlements';
import { razorpayAccount, razorpayCall, razorpayFailure, razorpayFinal, type RazorpayActionDeps } from '@/common/workflow-engine/connectors/razorpay-actions';
import type { Contract } from '@/common/workflow-engine/plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '@/common/workflow-engine/plugins/action-registry';
import type { BankAccountsService } from '../../accounting/banking/bank-accounts.service';
import { refusalMessage, syncActingUser } from '../order-import';
import { razorpayStatementRows } from './razorpay-statement';

/** An entry is read once it is this old, so one still being processed is read whole on a later run. */
export const SETTLE_SECONDS = 60;
/** Each run reads again this far behind its cursor: a settlement or refund processed days after it was made is still found. */
export const LOOKBACK_SECONDS = 3 * 24 * 3600;
/** How far back a sync that starts from "all" reads on its first run. */
export const FIRST_RUN_SECONDS = 30 * 24 * 3600;

export type StatementImportDeps = RazorpayActionDeps & { readonly bankAccounts: Pick<BankAccountsService, 'importFeed'> };

const ymd = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString().slice(0, 10);

/**
 * The Razorpay account's statement in (#195): captured payments, processed refunds and settlements, with each
 * settlement's fee and GST, become lines of the company's Razorpay clearing bank account, each once (see
 * razorpayStatementRows). Bank reconciliation then matches them: payments to the payment sync's receipts by their
 * reference, settlements to the transfer to the bank by their UTR, and bank rules can book the fees.
 *
 * Each run reads from three days before its cursor (a settlement or refund processed later is still seen) up to a
 * minute ago, then moves the cursor there; a busier window is read on by the next run at once. A run that brings
 * nothing new records no import. The lines are imported as the user who created the sync.
 */
export class RazorpayStatementImportAction implements WorkflowAction {
  readonly type = RAZORPAY_STATEMENT_ACTION;
  readonly executable = true;
  readonly contract: Contract = {
    version: 1,
    strict: true,
    description: "Import the Razorpay account's payments, refunds, settlements and fees into its clearing bank account (a settlement sync, #195).",
    params: {
      connection: { type: 'string', description: 'Name of a Razorpay connection', required: true },
      bankAccountId: { type: 'string', description: "The company's bank account that stands for the Razorpay balance", required: true },
    },
  };

  constructor(
    private readonly deps: StatementImportDeps,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async execute(ctx: ActionContext, params?: Readonly<Record<string, unknown>>): Promise<ActionResult> {
    if (!ctx.syncId) return razorpayFinal('no sync to import for');
    if (typeof params?.bankAccountId !== 'string') return razorpayFinal('no bank account named');
    const account = await razorpayAccount(this.deps.connections, params.connection);
    if ('failed' in account) return account.failed;
    const { prisma } = this.deps;
    const sync = await prisma.integrationSync.findFirst({ where: { id: ctx.syncId, companyId: ctx.companyId }, select: { id: true, cursorAt: true, createdById: true } });
    if (!sync) return razorpayFinal('its sync no longer exists');
    const user = await syncActingUser(prisma, ctx.companyId, sync.createdById);
    if (!user) return razorpayFinal('the user who created the sync can no longer act for the company; create the sync again as an active user');

    const call = razorpayCall(this.deps, this.type, ctx);
    const to = Math.floor(this.now().getTime() / 1000) - SETTLE_SECONDS;
    const from = Math.max(0, sync.cursorAt ? Math.floor(sync.cursorAt.getTime() / 1000) - LOOKBACK_SECONDS : to - FIRST_RUN_SECONDS);
    try {
      const payments = await paymentsBetween(account.access, from, to, call);
      const refunds = await refundsBetween(account.access, from, to, call);
      const settlements = await settlementsBetween(account.access, from, to, call);
      const rows = razorpayStatementRows({ payments: payments.payments, refunds: refunds.items, settlements: settlements.items });

      let imported = 0;
      if (rows.length) {
        try {
          imported = (await this.deps.bankAccounts.importFeed(user, ctx.companyId, params.bankAccountId, { name: `Razorpay ${account.name} ${ymd(from)} to ${ymd(to)}`, format: 'razorpay', rows })).imported;
        } catch (err) {
          // The bank account is gone or inactive: a person has to point the sync at another.
          if (err instanceof BadRequestException || err instanceof NotFoundException) return razorpayFinal(`the bank account: ${refusalMessage(err)}`);
          throw err;
        }
      }

      // A kind that filled its run's read: the next run reads on from the last of it, at once.
      const cutOff = [payments.more ? payments.payments.at(-1)?.createdAt : undefined, refunds.more ? latest(refunds.items) : undefined, settlements.more ? latest(settlements.items) : undefined].filter(
        (t): t is number => typeof t === 'number',
      );
      await prisma.integrationSync.update({
        where: { id: sync.id },
        data: cutOff.length ? { cursorAt: new Date(Math.min(...cutOff) * 1000), cursorId: null, nextRunAt: this.now() } : { cursorAt: new Date(to * 1000), cursorId: null },
      });
      const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
      const read = `${count(payments.payments.length, 'payment')}, ${count(refunds.items.length, 'refund')}, ${count(settlements.items.length, 'settlement')} read`;
      return { performed: true, detail: `razorpay: ${imported ? `imported ${count(imported, 'new line')}` : 'nothing new'} (${read})` };
    } catch (err) {
      return razorpayFailure(err);
    }
  }
}

const latest = (items: readonly { createdAt: number }[]) => (items.length ? Math.max(...items.map((i) => i.createdAt)) : undefined);
