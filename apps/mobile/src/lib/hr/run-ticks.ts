import { create } from 'zustand';
import { isDoorClosed, useHrDoor } from '@/lib/hr/hr-door';
import type { Finding } from '@/lib/hr/run-types';
import { hrIdentity } from '@/lib/hr/who';
import { useAuthStore } from '@/store/authStore';

/**
 * The points of a check that somebody has looked at, until the run is sent for review. They stay in the memory of the app, so that a look
 * at another page does not lose them, and are never on the phone. Only the hashes are kept: a point that has changed has another one, so
 * it is open again by itself. The website's payroll/run/use-ticks.
 */

/** `known`: what the list held when the server refused it. Every other point is new. */
export type Ticks = { ticked: ReadonlySet<string>; known: ReadonlySet<string> | null };
export const NO_TICKS: Ticks = { ticked: new Set(), known: null };

export const withTick = (now: Ticks, hash: string, isOn: boolean): Ticks => {
  const ticked = new Set(now.ticked);
  if (isOn) ticked.add(hash);
  else ticked.delete(hash);
  return { ...now, ticked };
};
/** `shown`: the points that were on the page when the server refused them. */
export const afterRefusal = (now: Ticks, shown: readonly Pick<Finding, 'hash'>[]): Ticks => ({ ...now, known: new Set(shown.map(({ hash }) => hash)) });

type Store = { of: Readonly<Record<string, Ticks>> };
export const useRunTicks = create<Store>()(() => ({ of: {} }));

type RunOfTicks = { id: string; status: string; returnedAt?: string | null };
/** None from before the run was sent back counts afterwards, and none once it is no draft. */
const keyOf = ({ id, returnedAt }: RunOfTicks) => `${id} ${returnedAt ?? ''}`;
export const ticksOf = ({ of }: Store, run: RunOfTicks): Ticks => (run.status === 'DRAFT' && of[keyOf(run)]) || NO_TICKS;
export const changeTicks = (run: RunOfTicks, change: (now: Ticks) => Ticks): void => useRunTicks.setState((now) => ({ of: { ...now.of, [keyOf(run)]: change(ticksOf(now, run)) } }));

const forget = () => useRunTicks.setState({ of: {} });
// They are those of one person in one workspace.
useAuthStore.subscribe((now, before) => {
  if (hrIdentity(now.user) !== hrIdentity(before.user)) forget();
});
useHrDoor.subscribe(() => {
  if (isDoorClosed()) forget();
});
