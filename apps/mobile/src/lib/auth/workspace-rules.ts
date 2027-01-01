/**
 * Which workspace a fresh sign-in on this phone opens (mobile roadmap P7), with no React Native
 * imports so it runs in Node tests. The server opens the workspace used last anywhere; the phone
 * remembers its own and moves there, and asks once when it has never chosen and there is a choice.
 */
export type ChoiceWorkspace = { companyId: string; companyName: string; role: string; active: boolean };

export type WorkspaceAfterSignIn =
  /** First sign-in on this phone with a choice: show "Which workspace?". */
  | { action: 'pick' }
  /** This phone used another workspace last, and the person is still in it: open that one. */
  | { action: 'switch'; companyId: string }
  /** Keep the workspace the server opened, and remember it for this phone. */
  | { action: 'stay'; remember: string | null };

export function workspaceAfterSignIn(workspaces: ChoiceWorkspace[] | null | undefined, remembered: string | null): WorkspaceAfterSignIn {
  const list = workspaces ?? [];
  const active = list.find((w) => w.active)?.companyId ?? null;
  if (list.length < 2) return { action: 'stay', remember: active };
  if (!remembered) return { action: 'pick' };
  if (remembered === active) return { action: 'stay', remember: active };
  // Removed from the one this phone used: the server's choice stands (and is remembered now).
  if (!list.some((w) => w.companyId === remembered)) return { action: 'stay', remember: active };
  return { action: 'switch', companyId: remembered };
}

/** The remembered choices, one per person who signs in on this phone. */
export type RememberedWorkspaces = Record<string, string>;

export function parseRemembered(raw: string | null): RememberedWorkspaces {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value as Record<string, unknown>).filter((e): e is [string, string] => typeof e[1] === 'string'));
  } catch {
    return {};
  }
}

/** Role names as people say them ("INVENTORY_MANAGER" → "Inventory manager"). */
export function roleLabel(role: string): string {
  const words = role.toLowerCase().split('_').filter(Boolean);
  if (words.length === 0) return '';
  const text = words.join(' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What still waits on this phone, documents and what was done in the CRM, counted by the workspace it was made in. */
export function waitingByCompany(rows: ReadonlyArray<{ owner: string; state: string; companyId?: string }>, userId: string): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const row of rows) {
    if (!row.companyId || row.state === 'done' || !row.owner.startsWith(`${userId}:`)) continue;
    counts[row.companyId] = (counts[row.companyId] ?? 0) + 1;
  }
  return counts;
}
