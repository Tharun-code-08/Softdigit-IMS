/** When a conversation goes down to what was added at its end. Pure rules, tested in thread-end.test.ts; components/kit/Thread follows them. */

/** Where the list stands: how far down it is, how much of it is in view, and how long all of it is. */
export type ThreadPlace = { offset: number; inView: number; whole: number };
/** `atEnd`: the newest is in view, or the list is on its way there. `offset`: how far down it was last. */
export type ThreadState = { atEnd: boolean; offset: number };

/** A conversation opens at its end. */
export const OPENED: ThreadState = { atEnd: true, offset: 0 };

/** So much of the end can be out of view, and it still counts as the end: a line or two. */
const NEAR = 80;

/**
 * After the list has moved. On its way down it passes places that are not the end, and a long answer or the keyboard can put the end out of view
 * without anybody having moved: so only a way up says that somebody reads further up.
 */
export function afterMove({ atEnd, offset }: ThreadState, now: ThreadPlace): ThreadState {
  const isNear = now.offset + now.inView >= now.whole - NEAR;
  return { atEnd: isNear || (atEnd && now.offset >= offset), offset: now.offset };
}

/** `talk`: which conversation it is. `written`: another text each time the person has written something, and never one from before again. */
export type ThreadOf = { talk: string; written?: string };

/** Something has been added. It goes down for whoever is at the end or has written it, and into another conversation. Who reads further up stays there. */
export const goesDown = ({ atEnd }: ThreadState, before: ThreadOf, now: ThreadOf): boolean =>
  atEnd || now.talk !== before.talk || (Boolean(now.written) && now.written !== before.written);
