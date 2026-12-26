/**
 * Who has a request of a person, and who may decide about it. No database here. Every kind of request asks the same
 * functions, so the app, the website and the reminders always name the same one.
 */

/** Who decides, as the company has chosen. */
export const REQUEST_PATHS = ['MANAGER', 'HR_ONLY', 'MANAGER_THEN_HR'] as const;
export type RequestPath = (typeof REQUEST_PATHS)[number];

/** Without a login for the Owner: every active Owner of the company has it. */
export type WaitsFor = { as: 'MANAGER' | 'HR'; userId: string } | { as: 'OWNER'; userId: null };

/** The one the request is about. `worksForHr`: also when their login for HR is another one than that of the app. */
export type AskingPerson = { userId: string | null; isOwner: boolean; worksForHr: boolean };

/** `userId`: null without a login that has joined. `isAway`: on approved leave for the whole of today. */
export type Manager = { userId: string | null; hasLeft: boolean; isBlocked: boolean; isAway: boolean };
/** `managers`: the one the person reports to, then the one above. `hr`: who stands for HR; null when nobody does. */
export type People = { managers: readonly Manager[]; hr: { userId: string; isOwner: boolean; isAway: boolean } | null };

export type Asked = {
  path: RequestPath;
  person: AskingPerson;
  /** The login that sent it for the person; null when they sent it themself. */
  filedBy: string | null;
  /** No manager is asked any more: one has said yes, none has answered in time, or the month of the days is closed. */
  isPastManagers: boolean;
};

/** Two managers who report to each other must not send a request around in a circle. */
const STEPS_UP = 2;
const OWNER: WaitsFor = { as: 'OWNER', userId: null };

/** Null for an Owner: nobody decides about them, and what they enter counts at once. */
export function whoHasIt({ path, person, filedBy, isPastManagers }: Asked, { managers, hr }: People): WaitsFor | null {
  if (person.isOwner) return null;
  if (person.worksForHr) return OWNER;
  const isOutside = (userId: string | null): userId is string => userId !== null && userId !== person.userId && userId !== filedBy;
  if (path !== 'HR_ONLY' && !isPastManagers) {
    for (const { userId, hasLeft, isBlocked, isAway } of managers.slice(0, STEPS_UP)) {
      if (isOutside(userId) && !hasLeft && !isBlocked && !isAway) return { as: 'MANAGER', userId };
    }
  }
  return hr && !hr.isOwner && !hr.isAway && isOutside(hr.userId) ? { as: 'HR', userId: hr.userId } : OWNER;
}

/**
 * Whether the one who has it can go on having it. Leave of theirs that begins later changes nothing, and somebody nearer who is
 * back again does not get it from them.
 */
export function staysWith(now: WaitsFor, asked: Asked, { managers, hr }: People): boolean {
  const only: People = {
    managers: managers.slice(0, STEPS_UP).filter(({ userId }) => userId === now.userId).map((manager) => ({ ...manager, isAway: false })),
    hr: hr && hr.userId === now.userId ? { ...hr, isAway: false } : null,
  };
  // What an Owner asks for waits for an Owner, although nobody has to decide about them.
  const next = whoHasIt({ ...asked, isPastManagers: now.as !== 'MANAGER' }, only) ?? OWNER;
  return next.as === now.as && next.userId === now.userId;
}

export type Waiting = { waitsFor: WaitsFor; path: RequestPath; person: AskingPerson };
export type Decider = {
  userId: string;
  isOwner: boolean;
  /** The Owner, HR, and whoever else may change staff on the website. Not by the switch alone: without an HR role it refuses nobody. */
  decidesForHr: boolean;
  /** The request is about themself, by any login of theirs. */
  isOwn: boolean;
};

/** Null: they may decide now. NOT_THEIRS says nothing about the person: whoever hears it may not know more. */
export function whyNotTheirs({ waitsFor, person }: Waiting, { userId, isOwner, decidesForHr, isOwn }: Decider): 'OWN_RECORD' | 'OWNER_ONLY' | 'NOT_THEIRS' | null {
  if (isOwner) return null;
  if (isOwn) return 'OWN_RECORD';
  if (decidesForHr) return person.worksForHr ? 'OWNER_ONLY' : null;
  if (waitsFor.userId !== userId) return 'NOT_THEIRS';
  // They got the HR role after they had asked, and the request has not gone to the Owner yet.
  return person.worksForHr ? 'OWNER_ONLY' : null;
}

/** Whether nobody is asked after this answer. */
export const isFinal = ({ waitsFor, path }: Pick<Waiting, 'waitsFor' | 'path'>, { decidesForHr }: Pick<Decider, 'decidesForHr'>, decision: 'APPROVED' | 'REJECTED'): boolean =>
  decision === 'REJECTED' || decidesForHr || path !== 'MANAGER_THEN_HR' || waitsFor.as !== 'MANAGER';

/** The manager whose turn it was when somebody else decided. */
export const inPlaceOf = ({ waitsFor }: Pick<Waiting, 'waitsFor'>, { userId }: Pick<Decider, 'userId'>): string | null =>
  waitsFor.as === 'MANAGER' && waitsFor.userId !== userId ? waitsFor.userId : null;
