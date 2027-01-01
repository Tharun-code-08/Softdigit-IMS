/** How long a request to delete an account may wait before it is handled. */
export const ACCOUNT_DELETION_WAIT_DAYS = 30;

/** The suspension reason of a workspace closed because its owner asked to delete their account. Support can reactivate it. */
export const CLOSED_ON_REQUEST_REASON = 'Closed at the request of its owner (account deletion).';

/** Whether a workspace is closed for that reason (and not for another one, or open again). */
export const isClosedOnRequest = (company: { suspendedAt?: Date | string | null; suspendedReason?: string | null }): boolean =>
  Boolean(company.suspendedAt) && company.suspendedReason === CLOSED_ON_REQUEST_REASON;
