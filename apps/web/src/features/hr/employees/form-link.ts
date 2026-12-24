/** Goes with every link to the employee form from inside HR, so that leaving the form leads back to that page. */
export const FROM_HR = { fromHr: true } as const;

/** Where the job of somebody is changed in a company with job histories. */
export const jobTabPath = (employeeId: string) => `/hr/employees/${encodeURIComponent(employeeId)}?tab=job`;

/** What the server refuses on one's own record. */
export const OWN_RECORD_NOTE = 'This is your own record. Only the Owner can change your pay, bank details, dates, status and login.';
