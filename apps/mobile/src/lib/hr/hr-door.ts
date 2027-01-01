import { create } from 'zustand';
import { describeError } from '@/lib/errors';
import { hrIdentity } from '@/lib/hr/who';
import { useAuthStore } from '@/store/authStore';

/**
 * How HR stands for this sign-in (the website's lib/hr-door). It knows neither the API nor any page: the API client
 * reports refusals here, and the HR pages (components/hr/HrGate) show what to do.
 */
export type HrClosedState =
  | 'SIGN_IN_AGAIN'
  | 'OTHER_SIGN_IN_REQUIRED'
  | 'TWO_STEP_REQUIRED'
  | 'OWN_PASSWORD_REQUIRED'
  | 'NEW_TWO_STEP_REQUIRED'
  | 'EMAIL_REQUIRED'
  /** Also what every server answers that has no HR for this app yet. */
  | 'WEBSITE_ONLY';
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
  /** Missing when a request was refused before the server said how the door stands. */
  can?: HrCan;
  /** The own staff record of the person, if they have one. */
  ownEmployeeId?: string | null;
  twoStep: HrTwoStep | null;
};

const CLOSED_BY = new Map<string, HrClosedState>([
  ['HR_SIGN_IN_AGAIN', 'SIGN_IN_AGAIN'],
  ['HR_NEEDS_OTHER_SIGN_IN', 'OTHER_SIGN_IN_REQUIRED'],
  ['HR_TWO_STEP_REQUIRED', 'TWO_STEP_REQUIRED'],
  ['HR_NEEDS_OWN_PASSWORD', 'OWN_PASSWORD_REQUIRED'],
  ['HR_NEEDS_NEW_TWO_STEP', 'NEW_TWO_STEP_REQUIRED'],
  ['HR_NEEDS_EMAIL', 'EMAIL_REQUIRED'],
  ['HR_WEBSITE_ONLY', 'WEBSITE_ONLY'],
]);
/** The pages are open, but this step needs a code typed in the last minutes. */
export const HR_CODE_REQUIRED = 'HR_CODE_REQUIRED';

/** Why the door refused, or null. Only a 403: with a 409 the page of the roles gets the same words about somebody else. */
export function doorCodeOf(error: unknown): string | null {
  const { status, code } = describeError(error);
  return status === 403 && code !== undefined && (CLOSED_BY.has(code) || code === HR_CODE_REQUIRED) ? code : null;
}

const STATES: ReadonlySet<unknown> = new Set(['OPEN', ...CLOSED_BY.values()]);

/** The answer of `GET /auth/hr-access`, or null when it is something else. */
export function readHrAccess(raw: unknown): HrAccess | null {
  const answer = raw as Partial<HrAccess> | null | undefined;
  if (typeof answer?.applies !== 'boolean') return null;
  // A state from a newer server has no screen in this build.
  const state = STATES.has(answer.state) ? answer.state! : 'WEBSITE_ONLY';
  return { ...answer, applies: answer.applies, state, codeUntil: answer.codeUntil ?? null, twoStep: answer.twoStep ?? null };
}

/** `access` is null until the server has answered. */
type Door = { access: HrAccess | null };
export const useHrDoor = create<Door>()(() => ({ access: null }));

/** Goes up each time HR opens, and with each change of `hrIdentity`: a refusal from before then says nothing about now. */
let opened = 0;
/** Goes up with everything learned about the door, so that an older answer still under way is not believed. */
let news = 0;

export const timesOpened = () => opened;
export const doorNews = () => news;

const closedState = (access: HrAccess | null): HrClosedState | null => (access?.applies && access.state !== 'OPEN' ? access.state : null);
export const isDoorClosed = () => closedState(useHrDoor.getState().access) !== null;
/** What the person has to do before HR opens, or null. */
export const useHrClosed = () => useHrDoor(({ access }) => closedState(access));

/** A request was refused, so the HR pages show what has to be done first. `sentAt` is `timesOpened()` when it was sent. */
export function closeDoorBy(code: string, sentAt?: number): void {
  const state = CLOSED_BY.get(code);
  if (!state || (sentAt !== undefined && sentAt < opened)) return;
  news += 1;
  useHrDoor.setState(({ access }) => ({ access: { twoStep: null, ...access, applies: true, state, codeUntil: null } }));
}

/** What the server says about the door: all of it, or only what has changed. */
export function setDoor(change: Partial<HrAccess>): void {
  news += 1;
  const { access: before } = useHrDoor.getState();
  const access = { ...before, ...change } as HrAccess;
  if (closedState(access) === null && closedState(before) !== null) opened += 1;
  useHrDoor.setState({ access });
}

/** An answer that is too old to say how the door stands still knows the person: their ways to a code, their rights and their own record. */
export const describeDoor = ({ can, twoStep, ownEmployeeId }: Partial<HrAccess>) =>
  useHrDoor.setState(({ access }) => ({ access: access && { ...access, can, ownEmployeeId, twoStep: twoStep ?? access.twoStep } }));

export function forgetDoor(): void {
  news += 1;
  opened += 1;
  useHrDoor.setState({ access: null });
}

// Another person, another workspace, another role, or nobody: what was known was about the one before.
useAuthStore.subscribe((now, before) => {
  if (hrIdentity(now.user) !== hrIdentity(before.user)) forgetDoor();
});
