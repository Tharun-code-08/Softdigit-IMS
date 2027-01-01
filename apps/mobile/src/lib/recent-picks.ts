/** The last few customers or suppliers that somebody has picked in a form, to be there before they type. Tested in recent-picks.test.ts. */

/** Only the name: the rest is read from the server when it is picked again, as it can be another one by then. */
export type RecentPick = { id: string; title: string };
const MOST = 5;

/** One list for each person and company. The person stands last: a sign-out finds it by them (lib/auth/sign-out-rules). */
export const recentKey = (what: string, user: { id?: string; companyId?: string | null } | null | undefined): string | null => (user?.id ? `recent-picks:${user.companyId ?? 'none'}:${what}:${user.id}` : null);

/** The newest stands first, and each one once. */
export const withPick = (picks: readonly RecentPick[], { id, title }: RecentPick): RecentPick[] => [{ id, title }, ...withoutPick(picks, id)].slice(0, MOST);
export const withoutPick = (picks: readonly RecentPick[], id: string): RecentPick[] => picks.filter((pick) => pick.id !== id);

export function readPicks(raw: string | null): RecentPick[] {
  try {
    const kept: unknown = JSON.parse(raw ?? '[]');
    if (!Array.isArray(kept)) return [];
    return (kept as (Partial<RecentPick> | null)[]).flatMap((pick) => (typeof pick?.id === 'string' && typeof pick.title === 'string' ? [{ id: pick.id, title: pick.title }] : [])).slice(0, MOST);
  } catch {
    return [];
  }
}
