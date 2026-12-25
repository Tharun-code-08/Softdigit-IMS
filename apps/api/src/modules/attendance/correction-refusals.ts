import { ConflictException, NotFoundException } from '@nestjs/common';
import type { HrRequestStatus } from '@prisma/client';

/** Why a request for a correction is not taken, or not taken back. The HR app reads the code, people read the message. */
export const requestKeyUsed = () => new ConflictException({ code: 'KEY_USED', message: 'This request was sent before with other content.' });
export const alreadyAsked = (id: string) => new ConflictException({ code: 'ALREADY_ASKED', message: 'You have already asked for a correction of this day. Wait for the answer, or take that request back first.', details: { id } });
export const tooFarBack = (days: number, firstDay: string) => new ConflictException({ code: 'TOO_FAR_BACK', message: `You can ask for a correction up to ${days} days back. Ask HR about an older day.`, details: { firstDay } });
export const requestNotFound = () => new NotFoundException({ code: 'REQUEST_NOT_FOUND', message: 'There is no such request of yours.' });
export const alreadyDecided = (details: { status: HrRequestStatus; by: string | null; at: string }) => new ConflictException({ code: 'ALREADY_DECIDED', message: 'This request has been decided already.', details });
