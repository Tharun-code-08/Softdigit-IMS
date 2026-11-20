import { ForbiddenException } from '@nestjs/common';
import { holdsPermission } from '../auth/permission-catalog';
import type { RequestUser } from '../types/request-user';

/**
 * Syncs that write into the books do it as the user who created them, so whoever decides what one does
 * must be allowed to make those records over the API too (any one of the permissions listed): a Razorpay
 * payment sync records payment receipts, a settlement sync imports bank statement lines, a Google Sheets
 * product sync makes and changes products (#195).
 *
 * Checked whenever what such a sync does is decided: when it is created or its definition changes, and when
 * the connection it reads changes what it reaches (its address, headers or key, or a vault secret it refers
 * to: pointed at another account, the same sync writes another account's records into the books). The import
 * also checks its creator on every run.
 */
export const SYNC_PERMISSIONS: Readonly<Record<string, readonly string[]>> = {
  'RAZORPAY:payment': ['shop:write', 'billing:write'],
  'RAZORPAY:settlement': ['accounting:bank'],
  'GOOGLE_SHEETS:product': ['product:write'],
};

/** Refuses a user who may not decide what a sync of this kind and entity does (403 SYNC_FORBIDDEN). */
export function assertMayDefineSync(user: Pick<RequestUser, 'permissions'>, kind: string, entity: string, sync?: string): void {
  const needs = SYNC_PERMISSIONS[`${kind}:${entity}`];
  if (!needs || needs.some((p) => holdsPermission(user.permissions ?? [], p))) return;
  const what = sync ? `Sync ${sync}, a ${kind} ${entity} sync,` : `A ${kind} ${entity} sync`;
  throw new ForbiddenException({ code: 'SYNC_FORBIDDEN', message: `${what} writes into the books as the user who made it, so changing what it does needs ${needs.join(' or ')}` });
}

/** Refuses a change to what a connection reaches unless the user may decide what each of its syncs does. */
export function assertMayRedirectSyncs(user: Pick<RequestUser, 'permissions'>, kind: string, syncs: readonly { readonly name: string; readonly entity: string }[]): void {
  for (const sync of syncs) assertMayDefineSync(user, kind, sync.entity, sync.name);
}
