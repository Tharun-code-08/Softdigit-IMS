import { ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import type { HrDueKind } from '@prisma/client';
import { refused } from '../../hr-setup/refusals';
import type { PfFindings } from './pf-checks';

const conflict = (code: string, message: string, details?: object) => new ConflictException({ code, message, ...(details && { details }) });

export const noDue = () => new NotFoundException({ code: 'NOT_FOUND', message: 'There is no approved run for this month.' });
export const noPayment = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This payment is not there any more.' });
export const noFile = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This file is not there any more.' });
export const ownersDue = () => new ForbiddenException({ code: 'OWNER_ONLY', message: "Somebody of this month is in the Owner's run. Only the Owner enters what was paid." });
/** Without an amount: from one others could work out what was paid. */
export const ownersPayments = () => new ForbiddenException({ code: 'OWNER_ONLY', message: 'What was paid for this is with the Owner, who also enters payments.' });
export const ownersFile = () => new ForbiddenException({ code: 'OWNER_ONLY', message: "Only the Owner makes the file of the people in the Owner's run." });

/** Never guessed from the amounts: from a wrong guess others could work out the pay. */
export const sayWhose = () => refused('holdsHidden', 'Say whether this payment holds pay that only you see.');

export const keyUsed = () => conflict('KEY_USED', 'This was sent before with other content.');
/** The offices of two places can give the same number. */
export const challanTwice = (kind: HrDueKind) =>
  conflict('CHALLAN_TWICE', kind === 'PROFESSIONAL_TAX' ? 'This number is entered for this half-year already. If it is of another office, add the place to the number.' : 'This challan number is entered for this due already.');
/** Its entry in the books was worked out with the older one. */
export const newerFirst = () => conflict('NEWER_FIRST', 'Take back the newer payment first.');
export const runSentBack = () => conflict('RUN_NOT_APPROVED', 'The run of this month was sent back, so nobody knows what is due. Enter the payment once the run is approved again.');
export const nothingOpen = () => conflict('NOTHING_OPEN', 'Nobody has to go into this file any more.');
export const fileStopped = ({ stops, warnings }: PfFindings) => conflict('FILE_STOPPED', 'The file cannot be made yet. Look at what has to be put right.', { stops, warnings });
export const alreadyFiled = () => conflict('ALREADY_FILED', 'Somebody in this file is in an approved return already. Make the file again.');
export const baseNotApproved = () => conflict('BASE_NOT_APPROVED', 'This file has what came on top of another return, which is not marked as approved. Mark that one first.');
export const laterReturn = () => conflict('LATER_RETURN', 'A later return stands on this one. Take that one back first.');
