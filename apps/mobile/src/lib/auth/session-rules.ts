/** Whose session it is, and what a renewal has changed in it. Pure rules, tested in session-rules.test.ts. */
import type { AuthUser } from '@/store/authStore';

type Person = Pick<AuthUser, 'id' | 'companyId'> | null | undefined;

/** One person in one company: what is asked, answered and kept for one of them is never for another. */
export const ownerOf = (user: Person): string => (user ? `${user.companyId ?? 'none'}:${user.id}` : 'nobody');

type Rights = Pick<AuthUser, 'role' | 'isHr' | 'permissions' | 'homeShopId' | 'shops'>;
const rightsOf = ({ role, isHr, permissions, homeShopId, shops }: Rights): string =>
  // What the phone has kept can be from a version that named less.
  JSON.stringify([role, isHr === true, [...(permissions ?? [])].sort(), homeShopId ?? null, (shops ?? []).map(({ id }) => id).sort()]);

/** The same person may do other things now, or the same in other shops: what was read before may no longer be theirs to see. */
export const hasOtherRights = (before: Rights, now: Rights): boolean => rightsOf(before) !== rightsOf(now);
