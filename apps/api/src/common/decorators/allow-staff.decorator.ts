import { SetMetadata } from '@nestjs/common';

export const ALLOW_STAFF_KEY = 'allowStaff';

/**
 * Opens a route to staff logins (role STAFF): people who use only the HR app. Without it,
 * StaffAccessGuard refuses the route to them (default deny). Mark a route only when it answers
 * about the signed-in person, and add it to staff-access.route-table.spec.ts.
 */
export const AllowStaff = () => SetMetadata(ALLOW_STAFF_KEY, true);
