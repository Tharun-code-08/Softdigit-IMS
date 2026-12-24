/** Goes with every link to the employee form from inside HR, so that leaving the form leads back to that page. */
export const FROM_HR = { fromHr: true } as const;

/** What the server refuses on one's own record: the job only in a company with the settings of HR. */
export const ownRecordNote = (withJob: boolean) => `This is your own record. Only the Owner can change your ${withJob ? 'job, ' : ''}pay, bank details, dates, status and login.`;

export const PAY_HIDDEN_NOTE = 'The pay of this person is hidden. Only the Owner sees and changes their pay, bank details, mobile number and login.';
