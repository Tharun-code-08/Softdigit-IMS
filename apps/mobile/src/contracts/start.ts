/** What the app opens with: who is signed in, what they may use, their shops, both homes, and what waits for them. */
import { amount, isObject, list, moment, one, text, z, type Answer } from './shape';

/** The renewed sign-in (api/client). */
export const renewal = one(
  'start.renewal',
  'POST',
  '/auth/mobile/refresh',
  z.object({
    accessToken: text,
    refreshToken: text,
    user: z.object({
      id: text,
      email: z.nullable(text),
      name: text,
      role: text,
      shopId: z.nullable(text),
      homeShopId: z.nullable(text),
      shops: z.array(z.object({ id: text, shopNumber: text, shopName: text })),
      permissions: z.array(text),
      shop: z.nullable(z.object({ id: text, shopNumber: text, shopName: text, isActive: z.boolean() })),
      avatarUrl: z.nullable(text),
      companyId: z.nullable(text),
      workspaces: z.array(z.object({ companyId: text, companyName: text, role: text, active: z.boolean() })),
      onboardingStage: text,
    }),
  }),
);

type SettingsModule = { usable: boolean; label: string; blockedBy: string | null; config: Record<string, unknown> };
/** Its `config` says which fields the company asks for and which it has hidden. */
const isConfig = (value: unknown): boolean => isObject(value) && Array.isArray(value.mandatoryFields) && Array.isArray(value.hiddenFields);
const isModule = (value: unknown): boolean => isObject(value) && typeof value.usable === 'boolean' && typeof value.label === 'string' && 'blockedBy' in value && isConfig(value.config);
const modules = z.custom<Record<string, SettingsModule>>((value) => isObject(value) && Object.keys(value).length > 0 && Object.values(value).every(isModule), { params: { expected: 'modules' } });

const counts = z.object({ users: z.number(), branches: z.number(), products: z.number() });
/** No limit is null. */
const limits = z.object({ users: z.nullable(z.number()), branches: z.nullable(z.number()), products: z.nullable(z.number()) });
/** Its `plan` has the counts only for people who look after the plan, and `mayChangeLogins` is there only for people who look after the users. `gstPortal`: only where a GSTIN can be looked up. */
export const settings = one(
  'start.settings',
  'GET',
  '/me/config',
  z.object({
    version: z.number(),
    modules,
    apps: z.array(z.object({ id: text, title: text, usable: z.boolean() })),
    regional: z.object({ currency: text, timeZone: text }),
    businessTemplate: z.nullable(text),
    phoneOff: z.array(text),
    plan: z.object({ name: text, priceVersion: text, state: text, reason: z.nullable(text), validUntil: z.nullable(moment), limits: z.optional(limits), usage: z.optional(counts), has: z.array(text) }),
    serverCan: z.array(text),
    mayChangeLogins: z.optional(z.boolean()),
    gstPortal: z.optional(z.boolean()),
  }),
);

export const shopList = list(
  'start.shops',
  '/shops',
  z.object({ id: text, shopNumber: text, shopName: text, isActive: z.boolean(), address: z.nullable(text), contactPerson: z.nullable(text), mobile: z.nullable(text), email: z.nullable(text) }),
);

/** The home of Inventory. `period`: what was sold and ordered on the days that were asked for, in `baseCurrency`. */
export const dashboard = one(
  'home.inventory',
  'GET',
  '/dashboard/summary',
  z.object({
    totalProducts: z.number(),
    lowStockCount: z.number(),
    recentTransactions: z.number(),
    baseCurrency: text,
    period: z.object({ from: moment, to: moment, salesTotal: amount, salesCount: z.number(), salesReturns: amount, purchasesTotal: amount, purchasesCount: z.number() }),
    kpiContext: z.object({
      totalWarehouses: z.number(),
      pendingPurchaseOrders: z.number(),
      pendingGoodsReceipts: z.number(),
      pendingRFQ: z.number(),
      pendingQuotations: z.number(),
      pendingSalesOrders: z.number(),
      transactionsPriorPeriod: z.number(),
    }),
    monthlyMovement: z.array(z.object({ month: text, receipts: z.number(), issues: z.number() })),
    categoryBreakdown: z.array(z.object({ category: text, count: z.number() })),
    recentGoodsReceipts: z.array(z.object({ id: text, grNumber: text, grDate: moment, supplier: text, totalValue: amount, status: text })),
    lowStockProducts: z.array(z.object({ id: text, productCode: text, description: text, currentStock: amount, minStockLevel: amount })),
    recentGoodsIssues: z.array(z.object({ id: text, giNumber: text, giDate: moment, status: text, issueReason: text })),
  }),
);

const side = z.object({
  open: amount,
  openCount: z.number(),
  overdue: amount,
  overdueCount: z.number(),
  dueIn7Days: amount,
  dueIn7DaysCount: z.number(),
  settledThisMonth: z.nullable(amount),
  mostOverdue: z.array(z.object({ id: text, number: text, partyName: text, dueDate: moment, daysOverdue: z.number(), open: amount })),
});
/** The home of Accounting. A part is null for who may not see it. */
export const overview = one(
  'home.accounting',
  'GET',
  '/finance/overview',
  z.object({
    asOf: moment,
    receivables: z.nullable(side),
    payables: z.nullable(side),
    books: z.nullable(z.object({ cashAndBank: amount, incomeMonthToDate: amount, expenseMonthToDate: amount, profitMonthToDate: amount })),
    stockValue: z.nullable(amount),
  }),
);

const person = z.nullable(z.object({ id: text, name: text }));
const approval = z.object({
  id: text,
  approvalType: text,
  referenceId: text,
  status: text,
  documentNumber: z.nullable(text),
  amount: z.nullable(amount),
  description: z.nullable(text),
  rejectionReason: z.nullable(text),
  requiredAt: z.nullable(moment),
  createdAt: moment,
  requestedBy: text,
  requester: person,
  assignedTo: text,
  approver: person,
});
export const approvalList = list('approval.list', '/approvals', approval, 'more');
export const approvalOne = one('approval.one', 'GET', '/approvals/:id', approval);

/** What became of a save whose answer was lost (lib/save-once): `kind` and `id` once it is saved. */
export const saveCheck = one('save.check', 'GET', '/saves/:key', z.object({ saved: z.boolean(), kind: z.optional(text), id: z.optional(text) }));

export type DashboardAnswer = Answer<typeof dashboard>;
