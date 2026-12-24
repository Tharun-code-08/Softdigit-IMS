import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common';
import { inWords } from '../hr-setup/refusals';

/** Every refusal has a code. One about a field names it as the body does, so the page puts the sentence beside it. */
const wrong = (code: string, field: string, message: string) => new BadRequestException({ code, message, details: { field } });

export const noEmployee = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This employee does not exist.' });

export const dayTooEarly = (field: string, first: Date) => wrong('DAY_TOO_EARLY', field, `Choose ${inWords(first)} or later.`);
export const dayTooLate = (field: string, after: Date) => wrong('DAY_TOO_LATE', field, `Choose a day before ${inWords(after)}.`);
export const beforeJoining = (field: string, name: string, joining: Date, today: Date) => wrong('BEFORE_JOINING', field, `${name} ${joining > today ? 'joins' : 'joined'} on ${inWords(joining)}.`);
export const afterLastDay = (field: string, lastDay: Date) => wrong('AFTER_LAST_DAY', field, `The last day is ${inWords(lastDay)}.`);
export const workedAfter = (field: string, name: string, day: Date) => wrong('WORKED_AFTER', field, `${name} checked in on ${inWords(day)}. Choose that day or a later one.`);
export const workedBefore = (field: string, name: string, day: Date) => wrong('WORKED_BEFORE', field, `${name} checked in on ${inWords(day)}. Choose that day or an earlier one.`);
export const afterJobChange = (day: Date) => wrong('AFTER_JOB_CHANGE', 'day', `The job changed on ${inWords(day)}. Choose that day or an earlier one.`);
export const reasonMissing = (message: string) => wrong('REASON_MISSING', 'reason', message);
export const noSuchShop = () => wrong('SHOP_NOT_FOUND', 'shopId', 'Choose a shop from the list.');
export const noSuchManager = () => wrong('MANAGER_NOT_FOUND', 'managerId', 'Choose a manager from the list.');
export const managerNotHere = (name: string, day: Date) => wrong('MANAGER_NOT_HERE', 'managerId', `${name} does not work here on ${inWords(day)}.`);
export const ownManager = () => wrong('OWN_MANAGER', 'managerId', 'Nobody can report to themselves.');
export const under14 = (field: string) => wrong('UNDER_14', field, 'Nobody may work here before they are 14.');

export const noChangeThen = () => new NotFoundException({ code: 'NO_CHANGE_THEN', message: 'No change starts on this day. It may have been taken back already.' });
export const changeHasStarted = () => new ConflictException({ code: 'CHANGE_HAS_STARTED', message: 'This change has started. Enter another one from today.' });
export const noLastDay = () => new ConflictException({ code: 'NO_LAST_DAY', message: 'There is no last day to take back. It may have been taken back already.' });

/** `names`: each reports to the next, and the last one to the first. */
const links = (names: string[]) => names.slice(1).map((name, index) => `${name} reports to ${names[index + 2] ?? names[0]}`).join(', ');
const noCircle = (names: string[]) => (names.length === 2 ? 'Two people cannot report to each other.' : 'People cannot report to each other in a circle.');
export const managerLoop = (names: string[]) => wrong('MANAGER_LOOP', 'managerId', `${links(names)}. ${noCircle(names)}`);
/** The same when a last day takes back the change that kept them apart. */
export const managerLoopByLastDay = (field: string) => (names: string[]) =>
  wrong('MANAGER_LOOP', field, `Changes of ${names[0]} after this last day are taken back with it. Then ${links(names)}. ${noCircle(names)} Choose another manager for ${names.at(-1)} first.`);
