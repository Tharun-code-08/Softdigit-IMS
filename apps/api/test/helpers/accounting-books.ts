import type { INestApplication } from '@nestjs/common';
import { ConfigDraftService } from '../../src/common/config/config-draft.service';
import { ConfigPublishService } from '../../src/common/config/config-publish.service';
import { TenantContext } from '../../src/common/tenant/tenant-context';
import { PrismaService } from '../../src/prisma/prisma.service';
import { authed, unwrap } from './e2e-http';
import type { WorkflowContext } from './workflow-fixture';

export type ActiveBooks = {
  /** Account id by chart template key (e.g. accounts.stock_in_hand). */
  accounts: Record<string, string>;
  booksStartDate: string;
};

/**
 * Turns a fixture company's books on: accounting module enabled, books set up
 * from the India template, a PAN and a bank account, then activated (books
 * start today). For specs that need documents to post to the ledger.
 * `beforeActivate` runs once the books are set up, before they are activated.
 */
export async function activateBooks(app: INestApplication, ctx: WorkflowContext, options: { beforeActivate?: (accounts: Record<string, string>) => Promise<void> } = {}): Promise<ActiveBooks> {
  const api = authed(app, ctx.token);
  await app.get(ConfigDraftService).create({ companyId: ctx.companyId, moduleKey: 'accounting', enabled: true, actorId: ctx.user.id });
  const active = await TenantContext.runWithSystemAccess(() =>
    app.get(PrismaService).configVersion.findFirst({ where: { companyId: ctx.companyId }, orderBy: { version: 'desc' }, select: { version: true } }),
  );
  await app.get(ConfigPublishService).publish({ companyId: ctx.companyId, expectedBaseVersion: active?.version ?? 0, actorId: ctx.user.id });
  await api.post('/api/v1/accounting/setup').send({}).expect(201);
  await api.patch('/api/v1/accounting/settings').send({ pan: 'AAACW1234K' }).expect(200);
  const list = unwrap<{ id: string; templateKey: string | null }[]>((await api.get('/api/v1/accounting/accounts').expect(200)).body);
  const accounts = Object.fromEntries(list.filter((a) => a.templateKey).map((a) => [a.templateKey!, a.id]));
  await api.post('/api/v1/accounting/accounts').send({ parentId: accounts.bank_accounts, code: '1121', name: 'Bank', accountType: 'BANK' }).expect(201);
  // Documents dated before the books start (they post nothing), entered while the books are set up.
  if (options.beforeActivate) await options.beforeActivate(accounts);
  const activated = unwrap<{ booksStartDate: string }>((await api.post('/api/v1/accounting/activate').send({}).expect(201)).body);
  return { accounts, booksStartDate: activated.booksStartDate };
}

/** Net balance (debit positive) of an account, optionally for one shop, from the posted ledger lines. */
export async function accountBalance(app: INestApplication, companyId: string, accountId: string, shopId?: string): Promise<string> {
  const sum = await TenantContext.runWithSystemAccess(() =>
    app.get(PrismaService).glEntry.aggregate({ where: { companyId, accountId, ...(shopId ? { shopId } : {}) }, _sum: { debit: true, credit: true } }),
  );
  return (Number(sum._sum.debit ?? 0) - Number(sum._sum.credit ?? 0)).toFixed(2);
}
