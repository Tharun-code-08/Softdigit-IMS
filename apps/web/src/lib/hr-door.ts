import { create } from 'zustand';

/**
 * How the HR pages stand for this sign-in, and the requests that wait until they are open again. It knows neither the
 * API nor any page: the API client reports refusals here, and the HR pages (features/hr/door) show what to do.
 */
export type HrClosedState =
  | 'LOCKED' | 'SIGN_IN_AGAIN' | 'TWO_STEP_REQUIRED' | 'OWN_PASSWORD_REQUIRED' | 'NEW_TWO_STEP_REQUIRED' | 'EMAIL_REQUIRED' | 'WEBSITE_ONLY';
export type HrCodeMethod = 'totp' | 'sms';
export type HrCodeChannel = 'sms' | 'whatsapp';

export type HrTwoStep = {
  enabled: boolean;
  method: HrCodeMethod | null;
  mobile: boolean;
  app: boolean;
  /** Masked. */
  phone: string | null;
  channels: Record<HrCodeChannel, boolean>;
  testCode?: string | null;
};
/** An older server names only the first. */
export type HrCan = { changePeople: boolean; showCode?: boolean; approvePhone?: boolean; giveHr?: boolean };
export type HrAccess = {
  /** False for everybody whose company has no HR role, and for those who see no salaries: nothing is asked of them. */
  applies: boolean;
  state: 'OPEN' | HrClosedState;
  /** Until when a step that needs a fresh code goes through. */
  codeUntil: string | null;
  lockMinutes: number;
  /** Missing when a request was refused before the server said how the door stands. */
  can?: HrCan;
  /** The own staff record of somebody who was invited to work for HR. It can be linked to another login of theirs, or to none. */
  ownEmployeeId?: string | null;
  twoStep: HrTwoStep | null;
};

type Waiting = { go: () => void; giveUp: (why?: Error) => void; needsCode: boolean; isSave: boolean };
type Door = {
  /** Null until the server has answered; then the pages work as if there was no door. */
  access: HrAccess | null;
  /** A step waits for a fresh code while the pages stay open. */
  needsCode: boolean;
  /** Something the person pressed waits for the code they type here. */
  stepWaits: boolean;
  /** "Lock now" did not reach the server, so only this browser is locked. */
  lockFailed: boolean;
};

const CLOSED_BY: Record<string, HrClosedState> = {
  HR_LOCKED: 'LOCKED',
  HR_SIGN_IN_AGAIN: 'SIGN_IN_AGAIN',
  HR_TWO_STEP_REQUIRED: 'TWO_STEP_REQUIRED',
  HR_NEEDS_OWN_PASSWORD: 'OWN_PASSWORD_REQUIRED',
  HR_NEEDS_NEW_TWO_STEP: 'NEW_TWO_STEP_REQUIRED',
  HR_NEEDS_EMAIL: 'EMAIL_REQUIRED',
  HR_WEBSITE_ONLY: 'WEBSITE_ONLY',
};
const CODE_REQUIRED = 'HR_CODE_REQUIRED';

/** The addresses behind the server's `@HrPages()`, by their first part: `/pos/shifts` is not one of them. */
const HR_ADDRESS = /^\/?(attendance|check-in-rules|employee-import|employees|hr-approvals|hr-extra|hr-history|hr-holidays|hr-home|hr-leave|hr-months|hr-notice|hr-permission|hr-roles|hr-settings|hr-setup|hr-setup-list|hr-shops|payroll|roster|shifts|staff-logins)(?=[/?]|$)/;
const DOOR_ADDRESS = /^\/?auth\/hr-access(?=[/?]|$)/;

/** Requests that say how long nobody has touched the page, so that loading in the background keeps nothing open. */
export const tellsIdleTime = (url = '') => HR_ADDRESS.test(url) || DOOR_ADDRESS.test(url);

/** Why the door refused, or null. Only a 403: with a 409 the page of the roles gets the same words about somebody else. */
export function doorCodeOf(error: unknown): string | null {
  const response = (error as { response?: { status?: number; data?: { error?: { code?: unknown } } } } | null)?.response;
  const code = response?.status === 403 ? response.data?.error?.code : undefined;
  return typeof code === 'string' && (code in CLOSED_BY || code === CODE_REQUIRED) ? code : null;
}

const NOTHING: Door = { access: null, needsCode: false, stepWaits: false, lockFailed: false };
export const useHrDoor = create<Door>()(() => NOTHING);

let isWatched = false;
let waiting: Waiting[] = [];
/** The page behind the lock is closed for good, so nothing it was loading has to wait. */
let isPageGone = false;
/** Goes up each time the pages open or a code is typed. */
let opened = 0;
/** Goes up with everything learned about the door, so that an older answer still under way is not believed. */
let news = 0;

export const timesOpened = () => opened;
export const doorNews = () => news;

const closedState = (access: HrAccess | null): HrClosedState | null => (access?.applies && access.state !== 'OPEN' ? access.state : null);
/** Why the pages are closed, or null while they are open. */
export const useHrClosed = () => useHrDoor(({ access }) => closedState(access));

const showWaiting = () => useHrDoor.setState({
  needsCode: waiting.some(({ needsCode }) => needsCode),
  stepWaits: waiting.some(({ needsCode, isSave }) => needsCode || isSave),
});

function settle(which: (request: Waiting) => boolean, how: 'go' | 'giveUp', why?: Error) {
  const chosen = waiting.filter(which);
  waiting = waiting.filter((request) => !which(request));
  showWaiting();
  chosen.forEach((request) => request[how](why));
}

/** Shows the lock, or what the person has to do first. */
export function closeDoor(state: HrClosedState) {
  news += 1;
  useHrDoor.setState(({ access }) => ({ access: { lockMinutes: 30, twoStep: null, ...access, applies: true, state, codeUntil: null } }));
}

/** Somebody was refused where they type their code: they have to do something else first. */
export const closeDoorBy = (code: string) => closeDoor(CLOSED_BY[code]);

/**
 * What the server says about the door. When it is open, the page goes on loading. What the person has pressed goes on only
 * after a code they typed here (`isOwnCode`): after one from another tab nobody may be looking, or it was done there.
 */
export function setDoor(change: Partial<HrAccess>, isOwnCode = false) {
  news += 1;
  const { access: before } = useHrDoor.getState();
  const access = { ...before, ...change } as HrAccess;
  const isOpen = closedState(access) === null;
  const isFreshCode = access.codeUntil !== null && access.codeUntil !== before?.codeUntil;
  if (isOpen && (closedState(before) !== null || isFreshCode)) opened += 1;
  useHrDoor.setState({ access, lockFailed: false });
  if (!isOpen) return;
  isPageGone = false;
  settle(({ needsCode, isSave }) => isOwnCode || (!needsCode && !isSave), 'go');
  // A step that needs a fresh code keeps waiting for it in its window.
  settle(({ needsCode }) => !needsCode || !access.applies, 'giveUp', new Error('This is not done yet. Do it again.'));
}

/** An answer that is too old to say how the door stands still knows the person: their ways to a code, their rights and their own record. */
export const describeDoor = ({ can, twoStep, ownEmployeeId }: Partial<HrAccess>) =>
  useHrDoor.setState(({ access }) => ({ access: access && { ...access, can, ownEmployeeId, twoStep: twoStep ?? access.twoStep } }));

/** Nobody will type a code for these: the steps end, and the page says so. */
export const giveUpCodeSteps = () => settle(({ needsCode }) => needsCode, 'giveUp');
/** The page behind the lock was closed, and is loaded anew after the code. A save that was pressed still waits. */
export function giveUpLoading() {
  isPageGone = true;
  settle(({ isSave }) => !isSave, 'giveUp');
}

/** The HR pages are on the screen from here on, until the function that comes back is called. */
export function watchDoor(): () => void {
  isWatched = true;
  return () => {
    isWatched = false;
    isPageGone = false;
    news += 1;
    settle(() => true, 'giveUp');
    useHrDoor.setState(NOTHING);
  };
}

/** `sentAt` is `timesOpened()` when it was sent; `isRepeat` marks a request that has already waited once. */
export type RefusedRequest = { url?: string; method?: string; sentAt?: number; isRepeat?: boolean };

/**
 * A request the door refused. The promise is kept when it may be sent again, and broken when it never may. Null: there
 * is nothing to wait for, so the page gets the refusal.
 */
export function waitAtDoor(code: string, { url = '', method = 'get', sentAt, isRepeat }: RefusedRequest): Promise<void> | null {
  if (!isWatched || !HR_ADDRESS.test(url)) return null;
  const needsCode = code === CODE_REQUIRED;
  // The door was opened while this request was on its way.
  if (sentAt !== undefined && sentAt < opened) return isRepeat ? null : Promise.resolve();
  if (!needsCode) closeDoorBy(code);
  // Typing a code helps only against these two.
  if (isRepeat || !(needsCode || code === 'HR_LOCKED')) return null;
  const isSave = method.toLowerCase() !== 'get';
  if (isPageGone && !isSave) return null;
  return new Promise<void>((go, giveUp) => {
    waiting.push({ go, giveUp, needsCode, isSave });
    showWaiting();
  });
}
