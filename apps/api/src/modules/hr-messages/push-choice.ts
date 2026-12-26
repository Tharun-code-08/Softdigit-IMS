import type { Notice, NoticeKind } from './my-notices';
import { PUSHES, SEVERAL } from './push-text';
import { TOLD_WITHIN } from './push-times';

/** A notice of the list, and whether the person has not opened it yet. */
export type Candidate = Notice & { isNew: boolean };
/** `of`: the notices it stands for. */
export type Push = { title: string; data: Record<string, string>; of: string[] };
type Phone = { registeredAt: Date; told: readonly string[] };
type Now = { now: Date; isNight: boolean; isHeard: (kind: NoticeKind) => boolean };

/** More than these at once come as one, so that a phone does not ring again and again. */
const ONE_BY_ONE = 3;

/** For the app: the kind, and the place and the id of the list, GET /hr/me/notices. */
const one = ({ id, kind, target }: Notice): Push => ({ title: PUSHES[kind].title, data: { type: kind, place: target.place, ...(target.id && { id: target.id }) }, of: [id] });
/** It leads to the list. */
const several = (notices: Notice[]): Push => ({ title: SEVERAL, data: { type: 'SEVERAL', place: 'NOTICES' }, of: notices.map(({ id }) => id) });

/**
 * What a phone is told now. No database here. `silent`: what the person does not want to hear, which is done with.
 * `isHeldBack`: something waits for the morning; it is looked for again then, so what is not true any more is not told.
 */
export function pushesFor(notices: Candidate[], { registeredAt, told }: Phone, { now, isNight, isHeard }: Now): { pushes: Push[]; silent: string[]; isHeldBack: boolean } {
  const fresh = notices.filter(({ id, at, isNew }) => isNew && at > registeredAt && now.getTime() - at.getTime() < TOLD_WITHIN && !told.includes(id)).reverse();
  const heard = fresh.filter(({ kind }) => isHeard(kind));
  const due = heard.filter(({ kind }) => !isNight || PUSHES[kind].about !== 'REST');
  // What is about the login or the account is never one of many.
  const alone = due.filter(({ kind }) => due.length <= ONE_BY_ONE || PUSHES[kind].about === 'SECURITY');
  const rest = due.filter((notice) => !alone.includes(notice));
  return {
    pushes: [...alone.map(one), ...(rest.length > 1 ? [several(rest)] : rest.map(one))],
    silent: fresh.filter((notice) => !heard.includes(notice)).map(({ id }) => id),
    isHeldBack: due.length < heard.length,
  };
}
