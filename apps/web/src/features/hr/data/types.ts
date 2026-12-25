export type RequestStatus = 'waiting' | 'approved' | 'rejected' | 'cancelled';
export type PermissionRequest = { id: string; name: string; status: RequestStatus; date: string; from: string; to: string };
export type PermissionPolicy = { hoursPerMonth: string; whenOver: 'leave' | 'refuse' };

/** `today` is the server’s, in the company’s time zone; pages never read the browser’s clock. */
export type Me = { name: string; company: string; today: string };
