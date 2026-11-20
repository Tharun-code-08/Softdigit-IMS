import { BadRequestException, NotFoundException } from '@nestjs/common';
import { holdsPermission } from '@/common/auth/permission-catalog';
import type { ModuleAccessService } from '@/common/config/module-access.service';
import { paymentsBetween } from '@/common/integrations/razorpay/razorpay-payments';
import { ENTRIES_PER_RUN, RAZORPAY_STATEMENT_ACTION, refundsBetween, settlementsBetween } from '@/common/integrations/razorpay/razorpay-settlements';
import { readableWindow } from '@/common/integrations/razorpay/razorpay-window';
import type { RequestUser } from '@/common/types/request-user';
import { razorpayAccount, razorpayCall, razorpayFailure, razorpayFinal, type RazorpayActionDeps } from '@/common/workflow-engine/connectors/razorpay-actions';
import type { Contract } from '@/common/workflow-engine/plugins/contract';
import type { ActionContext, ActionResult, WorkflowAction } from '@/common/workflow-engine/plugins/action-registry';
import type { BankAccountsService } from '../../accounting/banking/bank-accounts.service';
import { refusalMessage, syncActingUser } from '../order-import';
import { razorpayStatementRows } from './razorpay-statement';

/** An entry is read once it is this old, so one still being processed is read whole on a later run. */
export const SETTLE_SECONDS = 60;
/** Each run reads again this far behind its cursor: a payment captured or a settlement processed days after it was made is still found. */
export const LOOKBACK_SECONDS = 3 * 24 * 3600;
/** How far back a sync that starts from "all" reads on its first run. */
export const FIRST_RUN_SECONDS = 30 * 24 * 3600;
/** The kinds of entry the statement is made of, as Razorpay lists them. */
const STATEMENT_PATHS = ['/payments', '/refunds', '/settlements'] as const;

/** Importing a bank statement over the API needs this (bank-accounts.controller); so does a sync that imports one. */
export const STATEMENT_PERMISSION = 'accounting:bank';
export const mayImportStatements = (user: Pick<RequestUser, 'permissions'>) => holdsPermission(user.permissions ?? [], STATEMENT_PERMISSION);

export type StatementImportDeps = RazorpayActionDeps & {
  readonly bankAccounts: Pick<BankAccountsService, 'importFeed'>;
  readonly modules: Pick<ModuleAccessService, 'isEnabled'>;
};

const ymd = (unixSeconds: number) => new Date(unixSeconds * 1000).toISOString().slice(0, 10);

/**
 * The Razorpay account's statement in (#195): captured payments, refunds and settlements, with each settlement's fee
 * and GST, become lines of the company's Razorpay clearing bank account, each once (see razorpayStatementRows). Bank
 * reconciliation then matches them: payments to the payment sync's receipts by their reference, settlements to the
 * transfer to the bank by their UTR, and bank rules can book the fees.
 *
 * Each run reads from three days before its cursor (a payment captured or a settlement processed later is still seen)
 * up to a minute ago, a stretch it can read whole (see readableWindow), then moves the cursor to its end; a busier
 * window is read on by the next run at once. A run that brings nothing new records no import. The lines are imported
 * as the user who created the sync, who must still be allowed to (accounting:bank), with Accounting on.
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
    if (!mayImportStatements(user)) return razorpayFinal(`the user who created the sync may not import bank statements (${STATEMENT_PERMISSION}); create the sync again as a user who may`);

    const call = razorpayCall(this.deps, this.type, ctx);
    const to = Math.floor(this.now().getTime() / 1000) - SETTLE_SECONDS;
    try {
      if (!(await this.deps.modules.isEnabled(ctx.companyId, null, 'accounting'))) return razorpayFinal('Accounting is turned off for this company');
      const window = await readableWindow(
        account.access,
        STATEMENT_PATHS,
        sync.cursorAt
          ? { start: Math.floor(sync.cursorAt.getTime() / 1000), lookback: LOOKBACK_SECONDS, to, limit: ENTRIES_PER_RUN }
          : { start: to - FIRST_RUN_SECONDS, lookback: 0, to, limit: ENTRIES_PER_RUN },
        call,
      );
      const payments = await paymentsBetween(account.access, window.from['/payments'], window.to, call);
      const refunds = await refundsBetween(account.access, window.from['/refunds'], window.to, call);
      const settlements = await settlementsBetween(account.access, window.from['/settlements'], window.to, call);
      const rows = razorpayStatementRows({ payments: payments.payments, refunds: refunds.items, settlements: settlements.items });

      let imported = 0;
      if (rows.length) {
        try {
          imported = (await this.deps.bankAccounts.importFeed(user, ctx.companyId, params.bankAccountId, { name: `Razorpay ${account.name} ${ymd(Math.min(...Object.values(window.from)))} to ${ymd(window.to)}`, format: 'razorpay', rows })).imported;
        } catch (err) {
          // The bank account is gone or inactive: a person has to point the sync at another.
          if (err instanceof BadRequestException || err instanceof NotFoundException) return razorpayFinal(`the bank account: ${refusalMessage(err)}`);
          throw err;
        }
      }

      await prisma.integrationSync.update({
        where: { id: sync.id },
        data: { cursorAt: new Date(window.cursor * 1000), cursorId: null, ...(window.more ? { nextRunAt: this.now() } : {}) },
      });
      const count = (n: number, noun: string) => `${n} ${noun}${n === 1 ? '' : 's'}`;
      const read = `${count(payments.payments.length, 'payment')}, ${count(refunds.items.length, 'refund')}, ${count(settlements.items.length, 'settlement')} read`;
      return { performed: true, detail: `razorpay: ${imported ? `imported ${count(imported, 'new line')}` : 'nothing new'} (${read}${window.more ? '; more on the next run' : ''})` };
    } catch (err) {
      return razorpayFailure(err);
    }
  }
}
