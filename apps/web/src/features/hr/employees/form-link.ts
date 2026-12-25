/** Goes with every link to the employee form from inside HR, so that leaving the form leads back to that page. */
export const FROM_HR = { fromHr: true } as const;

/** Where the job of somebody is changed in a company with job histories. */
export const jobTabPath = (employeeId: string) => `/hr/employees/${encodeURIComponent(employeeId)}?tab=job`;

/** Where the pay of somebody is set in a company with the new payroll. `month`: the one that the page is about. */
export const salaryTabPath = (employeeId: string, month?: string | null) => `/hr/employees/${encodeURIComponent(employeeId)}?tab=salary${month ? `&month=${month}` : ''}`;

/** What the server refuses on one's own record: the job only in a company with the settings of HR. */
export const ownRecordNote = (withJob: boolean) => `This is your own record. Only the Owner can change your ${withJob ? 'job, ' : ''}pay, bank details, ID numbers, dates, status and login.`;

export const PAY_HIDDEN_NOTE = 'The pay of this person is hidden. Only the Owner sees and changes their pay, bank details, mobile number and login.';
