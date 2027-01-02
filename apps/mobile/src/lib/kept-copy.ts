/**
 * The copy of what was read that stands on the phone. Its keys name no person, so the copy does: it is opened only for the person and the
 * company that it was written for. Pure rules, tested in kept-copy.test.ts; lib/query-client reads and writes it.
 */
import { hashKey } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { ownerOf } from '@/lib/auth/session-rules';
import { textBytes } from '@/lib/text-mark';
import type { AuthUser } from '@/store/authStore';

/** `owner` is missing in the copy of an earlier version, which emptied it at every sign-out and change of company. */
export type KeptCopy = PersistedClient & { owner?: string };

/** What was read is that of whoever is signed in at that moment. */
export const signCopy = (copy: PersistedClient, user: AuthUser | null): KeptCopy => ({ ...copy, owner: ownerOf(user) });

type KeptQuery = PersistedClient['clientState']['queries'][number];
const isSettings = ({ queryKey }: KeptQuery): boolean => queryKey[0] === 'mobile-config';

const WEEK_MS = 7 * 24 * 60 * 60_000;
/**
 * The copy as it is worth writing: nothing that was read more than a week ago. Never without the settings, however old they are: those that are lent to a newly chosen shop
 * count as the oldest there are (lib/working-shop-move), and without them every page stays closed offline. `hasProducts`: the work copy on the phone has the products
 * (lib/work-copy), so their lists stand here no more. Until it was read for the first time they stay, or a phone without a signal would lose them.
 */
export function worthKeeping(copy: PersistedClient, { now, hasProducts }: { now: number; hasProducts: boolean }): PersistedClient {
  const isWorth = (query: KeptQuery): boolean => {
    const [kind, part, filters] = query.queryKey as readonly [unknown, unknown?, unknown?];
    if (isSettings(query)) return true;
    if (now - query.state.dataUpdatedAt > WEEK_MS) return false;
    if (kind !== 'products' || part !== 'list') return true;
    // The products of the work copy among the lists (lib/query-client) have a place of their own.
    return !hasProducts && (filters as { copy?: boolean } | undefined)?.copy !== true;
  };
  return { ...copy, clientState: { ...copy.clientState, queries: copy.clientState.queries.filter(isWorth) } };
}

/** How many bytes it may have. */
export const MOST_READ = 600_000;
/** The same while the products are still part of it. One entry of more than about 2 MB cannot be read back on Android, and then all of it is lost. */
export const MOST_WITH_PRODUCTS = 1_500_000;

/** The copy as text. What does not fit is left out, the oldest first, and the settings last of all. */
export function writtenText(copy: PersistedClient, most: number): string {
  const text = JSON.stringify(copy);
  // No letter takes more than three bytes.
  if (text.length * 3 <= most || textBytes(text) <= most) return text;
  const { queries } = copy.clientState;
  const ranked = [...queries].sort((one, other) => Number(isSettings(other)) - Number(isSettings(one)) || other.state.dataUpdatedAt - one.state.dataUpdatedAt);
  const withOnly = (kept: KeptQuery[]): PersistedClient => ({ ...copy, clientState: { ...copy.clientState, queries: kept } });
  let left = most - textBytes(JSON.stringify(withOnly([])));
  const kept: KeptQuery[] = [];
  for (const query of ranked) {
    const bytes = textBytes(JSON.stringify(query)) + 1;
    if (bytes > left) continue;
    left -= bytes;
    kept.push(query);
  }
  return JSON.stringify(withOnly(kept));
}

function openQuery(query: KeptQuery, user: AuthUser): KeptQuery {
  if (!isSettings(query)) return query;
  // An earlier version did not name the company in this key (`mobileConfigKey`). Without these settings nothing could be received offline.
  const queryKey = query.queryKey.length === 3 ? [...query.queryKey, user.companyId ?? null] : query.queryKey;
  // They are read again as the app opens, however new they are: a section can have been switched off.
  return { ...query, queryKey, queryHash: hashKey(queryKey), state: { ...query.state, isInvalidated: true } };
}

/** The copy as it is opened for this person, or undefined when it is not theirs. */
export function openCopy(copy: KeptCopy | undefined, user: AuthUser | null): PersistedClient | undefined {
  if (!copy || !user || (copy.owner !== undefined && copy.owner !== ownerOf(user))) return undefined;
  const { owner: _owner, ...kept } = copy;
  return { ...kept, clientState: { ...kept.clientState, queries: kept.clientState.queries.map((query) => openQuery(query, user)) } };
}
