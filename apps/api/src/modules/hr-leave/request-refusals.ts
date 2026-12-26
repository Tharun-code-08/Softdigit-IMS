import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import type { HrRequestStatus } from '@prisma/client';
import { hrRefusal } from '../../common/auth/hr-office.service';
import { inWords } from '../hr-setup/refusals';
import type { LeaveCount } from './leave-count';
import type { DeciderView } from './request-people';

/** Why somebody cannot decide about a request, or see it. The website and the app read the code, people read the message. */
const conflict = (code: string, message: string, details?: object) => new ConflictException({ code, message, ...(details && { details }) });

/** Says no more, because whoever asks may not know that there is such a request. */
export const noSuchRequest = () => new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'This request was not found. Load the list again.' });
export const ownRequest = () => hrRefusal('OWN_RECORD', 'This is your own request. Only the Owner can decide it.');
export const ownerDecides = () => hrRefusal('OWNER_ONLY', 'This person works for HR. Only the Owner can decide about it.');

export type Decision = { status: Exclude<HrRequestStatus, 'WAITING'>; by: string | null; at: string; inPlaceOf: string | null };
const WHAT: Record<Decision['status'], string> = { APPROVED: 'approved', REJECTED: 'rejected', CANCELLED: 'cancelled' };
export const decidedAlready = (details: Decision) => conflict('ALREADY_DECIDED', `This request is ${WHAT[details.status]} already${details.by ? `, by ${details.by}` : ''}.`, details);
export const movedOn = (decides: DeciderView) => conflict('MOVED_ON', `${decides.name ?? 'Somebody else'} has this request now.`, { decides });
export const seenNothing = () => new BadRequestException({ message: 'Send what you have seen of the request.', details: { field: 'seen' } });
export const countChanged = (count: LeaveCount) => conflict('COUNT_CHANGED', 'What this leave takes has changed since you opened it. Look at it again.', { count });
export const onlyReject = (first: Date) => conflict('HAS_CLOSED_DAYS', `This leave has days before ${inWords(first)}, which can no longer change. It can only be rejected.`);
export const notPossible = (problem: string) => conflict('NOT_POSSIBLE', problem);
