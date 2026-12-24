import { SetMetadata } from '@nestjs/common';

export const AFTER_LAST_DAY_KEY = 'afterLastDay';
/** SEND: what waits on the phone, for two days more. LEAVE: sign out, or go to another company. */
export type AfterLastDay = 'SEND' | 'LEAVE';

/**
 * Keeps a route open to a staff login whose person does not work here any more. Without it, StaffAccessGuard closes the
 * route from the day after the last day on. Add the route to staff-access.route-table.spec.ts.
 */
export const AllowAfterLastDay = (what: AfterLastDay) => SetMetadata(AFTER_LAST_DAY_KEY, what);
