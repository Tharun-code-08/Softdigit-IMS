import { BadRequestException, ConflictException, ForbiddenException, NotFoundException } from '@nestjs/common';
import { hrRefusal } from '../../common/auth/hr-office.service';
import { inWords } from '../hr-setup/refusals';
import { inDays, type Wrong } from './leave-rules';

/** Every refusal has a code. One about a field names it as the body does, so the page puts the sentence beside it. */
type About = { field: string; typeId?: string };
const wrong = (code: string, message: string, details: About) => new BadRequestException({ code, message, details });
const conflict = (code: string, message: string, details?: About & Record<string, unknown>) => new ConflictException({ code, message, ...(details && { details }) });

export const leaveOff = () => new ForbiddenException({ code: 'LEAVE_OFF', message: 'Leave has no first day yet. Set it in the settings first.' });
export const ownRecord = () => hrRefusal('OWN_RECORD', 'This is your own record. Only the Owner can change your leave.');
/** A key that came with something else before. */
export const sentBefore = () => conflict('KEY_USED', 'This was sent before with other content.');

export const noSuchType = () => new NotFoundException({ code: 'TYPE_NOT_FOUND', message: 'This leave type was not found. Load the page again.' });
export const noSuchRules = () => new NotFoundException({ code: 'RULES_NOT_FOUND', message: 'This change was not found. It may have been taken back already.' });
export const nameTaken = (field: string, name: string) => conflict('NAME_TAKEN', `There is already a leave type called "${name}".`, { field });
export const kindInUse = (field: string) => conflict('KIND_IN_USE', 'There is already a type of this kind in use.', { field });
export const typeStays = () => conflict('TYPE_STAYS', 'Earned, sick and casual leave can be changed, not archived.', { field: 'archived' });
export const typeArchived = () => conflict('TYPE_ARCHIVED', 'This type is in the archive. Take it out first.');
export const rulesHaveStarted = () => conflict('RULES_HAVE_STARTED', 'These rules have started. Change them from today or a later day instead.');
export const onlyRules = () => conflict('ONLY_RULES', 'A leave type needs rules. Archive the type instead.');
export const rulesRefused = ({ code, message, field }: Wrong) => wrong(code, message, { field });
/** `next`: the first day of the next leave year. */
export const yearIsGiven = (next: Date) => wrong('CREDIT_WITH_THE_YEAR', `Days of this leave year are given already. How they are given can change on ${inWords(next)}.`, { field: 'validFrom' });

export const startIsClosed = () => conflict('LEAVE_HAS_BALANCES', 'There are balances already, so this cannot change any more.');
/** Of a setting: with this value a type would be given in another way from inside a leave year on. */
export const switchInsideAYear = (type: string, { code, message }: Wrong) => conflict(code, `This does not fit the leave type "${type}". ${message}`, { field: 'value' });

export const notStarted = (from: Date) => conflict('LEAVE_NOT_STARTED', `Leave starts on ${inWords(from)}. Until then enter the opening balance.`);
export const typeNotPossible = () => wrong('TYPE_NOT_POSSIBLE', 'Choose a leave type with a balance that is for this person on that day.', { field: 'typeId' });
export const tooManyTaken = (most: number) => conflict('BELOW_ZERO', `At most ${inDays(most)} can be taken away. Otherwise a balance falls below zero.`, { field: 'days', most });

/** Of the opening balance of one person. The page has a field for each type, so each of these names the type. */
export const notHereThen = (name: string, day: Date) => conflict('NOT_HERE_THEN', `${name} did not work here on ${inWords(day)}.`);
export const typeNotForThem = (typeId: string) => wrong('TYPE_NOT_POSSIBLE', 'This type is not for this person.', { field: 'typeId', typeId });
export const openingTooLow = (typeId: string, least: number) => conflict('BELOW_ZERO', `At least ${inDays(least)}. Otherwise a balance falls below zero.`, { field: 'days', typeId, least });
