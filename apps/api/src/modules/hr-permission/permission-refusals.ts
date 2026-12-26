import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { inWords } from '../hr-setup/refusals';
import type { PermissionCount } from './permission-plan';

/** Why somebody cannot have permission. The website and the app read the code, people read the message. */
const conflict = (code: string, message: string, details?: object) => new ConflictException({ code, message, ...(details && { details }) });

export const permissionNotHere = () => new ForbiddenException({ code: 'PERMISSION_OFF', message: 'Permission is not switched on for your company yet.' });
export const noSuchPermission = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This permission was not found. Load the page again.' });

type Shared = { requestId: string; date: string; isLeave: boolean; isWaiting: boolean };
/** The same refusals, about somebody else and to the person themself. */
export type PermissionWords = {
  noShiftThen: (day: Date) => ConflictException;
  outsideShift: (from: string, to: string) => ConflictException;
  overlaps: (shared: Shared) => ConflictException;
};
const words = (isAre: string, have: string, theirs: string): PermissionWords => ({
  noShiftThen: (day) => conflict('NO_SHIFT_THEN', `${have} no shift on ${inWords(day)}, so no permission is needed.`),
  outsideShift: (from, to) => conflict('OUTSIDE_SHIFT', `${theirs} shift is ${from} to ${to}. Choose times in it.`),
  overlaps: ({ isLeave, isWaiting, ...details }) => conflict('OVERLAPS', isWaiting ? `${have} already asked for ${isLeave ? 'leave' : 'permission'} at this time.` : `${isAre} already ${isLeave ? 'on leave' : 'allowed to be away'} at this time.`, details),
});
export const PERMISSION_ABOUT_THEM = words('They are', 'They have', 'Their');
export const PERMISSION_TO_THEM = words('You are', 'You have', 'Your');

export const halfDayNotPossible = () => conflict('HALF_DAY_NOT_POSSIBLE', 'Half a day of leave is not possible here. Choose other times, or time without pay.');
export const permissionCountChanged = (count: PermissionCount) => conflict('COUNT_CHANGED', 'What this permission takes has changed since you opened it. Look at it again.', { count });
export const permissionTooOld = (first: Date) => conflict('HAS_CLOSED_DAYS', `Days before ${inWords(first)} can no longer change. This request can only be rejected.`);
export const permissionStays = (first: Date) => conflict('HAS_CLOSED_DAYS', `Days before ${inWords(first)} can no longer change.`);
export const askHrInstead = () => conflict('ASK_HR', 'This day has started or is over. Ask HR to change it.');
export const askTooFarBack = (first: Date, firstDay: string) => conflict('TOO_FAR_BACK', `You can ask for permission from ${inWords(first)} on. Ask HR about an older day.`, { firstDay });
export const permissionStillWaits = () => conflict('STILL_WAITS', 'Nobody has decided about this request yet. Approve or reject it first.');
export const permissionWasRejected = () => conflict('ALREADY_DECIDED', 'This request was rejected. Record a new permission instead.');
export const permissionIsCancelled = () => conflict('ALREADY_CANCELLED', 'This permission is cancelled already.');
