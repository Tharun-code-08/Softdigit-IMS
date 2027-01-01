import { SetMetadata } from '@nestjs/common';

export const ALLOW_HR_ALONE_KEY = 'allowHrAlone';

/**
 * Opens a route to somebody who works for HR alone (role STAFF with the HR mark), beside the HR pages and what every
 * staff login may do. Only for what the website and the phone app need on every page and for the person's own account; add it to
 * staff-access.route-table.spec.ts.
 */
export const AllowHrAlone = () => SetMetadata(ALLOW_HR_ALONE_KEY, true);
