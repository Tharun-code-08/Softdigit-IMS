import { ConflictException, NotFoundException } from '@nestjs/common';
import type { HrRequestStatus } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';

/** 17 December 2026 */
const inWords = (day: Date) => day.toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

/** Why a request for a correction is not taken, or not taken back. The HR app reads the code, people read the message. */
export const requestKeyUsed = () => new ConflictException({ code: 'KEY_USED', message: 'This request was sent before with other content.' });
export const alreadyAsked = (id: string) => new ConflictException({ code: 'ALREADY_ASKED', message: 'You have already asked for a correction of this day. Wait for the answer, or take that request back first.', details: { id } });
export const tooFarBack = (firstDay: Date) => new ConflictException({ code: 'TOO_FAR_BACK', message: `You can ask for a correction of a day from ${inWords(firstDay)} on. Ask HR about an older day.`, details: { firstDay: formatDay(firstDay) } });
export const requestNotFound = () => new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'There is no such request of yours.' });
export const alreadyDecided = (details: { status: HrRequestStatus; by: string | null; at: string }) => new ConflictException({ code: 'ALREADY_DECIDED', message: 'This request has been decided already.', details });
