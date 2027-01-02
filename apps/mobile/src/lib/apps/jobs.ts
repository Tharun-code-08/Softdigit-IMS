/**
 * What somebody can make new, in the order in which it is offered: on the two Homes, in the window of the "+" and for a product that was scanned. Each is the
 * `create` of a link in the page list, so that what hides the page (module, switch for phones, guest house, right) hides its job too.
 *
 * Money stands in Accounting only. What begins at another document, such as a delivery note, a credit note or an e-way bill, is made on the page of that one.
 * Pure, tested in jobs.test.ts.
 */
import type { Href } from 'expo-router';
import { linkOf, type PhoneLink } from '@/lib/apps/manifest';

/** The apps with a "+". */
export type JobApp = 'inventory' | 'accounting';
/** `id`: that of the link it belongs to. */
export type Job = { id: string; label: string; icon: PhoneLink['icon']; route: Href };

/** By the ids of their links. */
export const JOB_LINKS: Readonly<Record<JobApp, readonly string[]>> = {
  inventory: [
    'pos', 'goods-receipts', 'goods-issues', 'stock-transfers', 'stock-count', 'products', 'purchase-orders', 'sales-orders', 'quotations', 'material-requests', 'damaged-stock', 'returns',
    'supplier-returns', 'customers', 'suppliers',
  ],
  accounting: ['invoices', 'payments', 'supplier-bills', 'supplier-payments', 'cash-expenses', 'acc-customers', 'acc-suppliers'],
};

/** So many stand on a Home, and as tiles in the window of the "+". */
export const MAIN_JOBS = 6;

/** With a server that cannot list only what is unpaid: the list of all the bills, to open one there. */
const WITHOUT_UNPAID: Partial<Record<string, Href>> = { payments: '/accounting/bills?side=customer' as Href, 'supplier-payments': '/accounting/bills?side=supplier' as Href };

/** `mayMake`: the rule of lib/apps/resolve for this person. `listsUnpaid`: the server knows `unpaid-bills`. */
export const jobsFor = (app: JobApp, { mayMake, listsUnpaid }: { mayMake: (link: PhoneLink) => boolean; listsUnpaid: boolean }): Job[] =>
  JOB_LINKS[app].flatMap((id): Job[] => {
    const link = linkOf(id);
    if (!link?.create || !mayMake(link)) return [];
    return [{ id, label: link.create.label, icon: link.icon, route: (listsUnpaid ? undefined : WITHOUT_UNPAID[id]) ?? link.create.route }];
  });

/** Which job belongs to the page in front, or null. `side`: of the bills, as it stands in their address. Without the one side the tab shows the other. */
function jobOfPage(jobs: readonly Job[], path: string, side: string | undefined): string | null {
  if (/^\/products(\/|$)/.test(path)) return 'products';
  if (path !== '/accounting/bills') return null;
  return side === 'supplier' || !jobs.some(({ id }) => id === 'invoices') ? 'supplier-bills' : 'invoices';
}

/** The job of the page in front stands first, and the others stay as they are: a list that moves cannot be learned. */
export function jobsInFront(jobs: readonly Job[], path: string, side?: string): Job[] {
  const first = jobOfPage(jobs, path, side);
  return [...jobs.filter(({ id }) => id === first), ...jobs.filter(({ id }) => id !== first)];
}

/** Whether a job would only open the page a second time that is open already, without what is typed in it. Another side of the same list is another page. */
export const isOpenAlready = (route: Href, path: string, side?: string): boolean => String(route) === path || (side !== undefined && String(route) === `${path}?side=${side}`);
