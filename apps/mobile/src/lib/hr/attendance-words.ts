/** What stands in place of a page of attendance that is not for this person, or not in this company. The website's HrApp and roster/AttendanceSwitch. */
export const NOT_FOR_YOU = { title: 'Attendance is for the Owner and HR', message: 'Ask the Owner or HR when you need to know something about it.' } as const;
/** The same for Approvals and for leave. */
export const APPROVALS_NOT_FOR_YOU = { title: 'Approvals are for the Owner and HR', message: 'Ask the Owner or HR when something waits too long.' } as const;
export const LEAVE_NOT_FOR_YOU = { title: 'Leave is for the Owner and HR', message: 'Ask the Owner or HR when you need to know something about it.' } as const;
export const NOT_SWITCHED_ON = {
  title: 'Attendance is not switched on',
  message: 'Check-ins, the roster, shifts, holidays and check-in rules can be used once attendance is switched on for your company.',
} as const;
