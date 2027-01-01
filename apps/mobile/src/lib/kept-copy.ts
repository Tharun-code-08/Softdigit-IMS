/**
 * The copy of what was read that stands on the phone. Its keys name no person, so the copy does: it is opened only for the person and the
 * company that it was written for. Pure rules, tested in kept-copy.test.ts; lib/query-client reads and writes it.
 */
import { hashKey } from '@tanstack/react-query';
import type { PersistedClient } from '@tanstack/react-query-persist-client';
import { ownerOf } from '@/lib/auth/session-rules';
import type { AuthUser } from '@/store/authStore';

/** `owner` is missing in the copy of an earlier version, which emptied it at every sign-out and change of company. */
export type KeptCopy = PersistedClient & { owner?: string };

/** What was read is that of whoever is signed in at that moment. */
export const signCopy = (copy: PersistedClient, user: AuthUser | null): KeptCopy => ({ ...copy, owner: ownerOf(user) });

type KeptQuery = PersistedClient['clientState']['queries'][number];

function openQuery(query: KeptQuery, user: AuthUser): KeptQuery {
  if (query.queryKey[0] !== 'mobile-config') return query;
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
