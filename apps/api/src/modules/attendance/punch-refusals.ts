import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';

/**
 * Why a check-in or its photo is not taken. The HR app reads the code, people read the message. After TOO_OLD, KEY_USED and
 * BAD_CHECK_IN the phone deletes the check-in, and after BAD_PHOTO and PUNCH_NOT_FOUND the photo; after every other answer
 * it keeps them and tries again. So nothing that somebody can still put right may have one of these five.
 */
export const badCheckIn = (field?: string) => new BadRequestException({ code: 'BAD_CHECK_IN', message: 'This check-in cannot be read.', ...(field && { details: { field } }) });
export const tooOld = () => new ConflictException({ code: 'TOO_OLD', message: 'This check-in is more than 35 days old. Ask HR to enter the day.' });
export const keyUsed = () => new ConflictException({ code: 'KEY_USED', message: 'This check-in was sent before with other content.' });
export const badPhoto = () => new BadRequestException({ code: 'BAD_PHOTO', message: 'This photo cannot be read. It must be one JPEG of at most 1 MB.' });
export const punchNotFound = () => new NotFoundException({ code: 'PUNCH_NOT_FOUND', message: 'There is no such check-in of yours.' });

export const notAnEmployee = () => new ForbiddenException({ code: 'NOT_AN_EMPLOYEE', message: 'This login is not linked to an employee. Ask HR.' });
/** The same for somebody of another team, of another company, who has left, and for nobody at all. */
export const notInTeam = () => new NotFoundException({ code: 'PERSON_NOT_FOUND', message: 'This person is not in your team.' });
export const noTeam = () => new ForbiddenException({ code: 'NO_TEAM', message: 'Your last working day is over, so you do not see the team any more.' });
export const attendanceOff = () => new ForbiddenException({ code: 'ATTENDANCE_OFF', message: 'Attendance is not switched on for your company yet.' });
export const notWorkingThen = () => new ConflictException({ code: 'NOT_WORKING_THEN', message: 'HR has written that you do not work here on this day. Ask HR to check your first and last working day.' });
export const attendanceNotStarted = () => new ConflictException({ code: 'ATTENDANCE_NOT_STARTED', message: 'Attendance has not started in your shop on this day. Ask HR.' });
export const tooMany = () => new HttpException({ code: 'TOO_MANY', message: 'There are too many check-ins for one day. This one can be sent tomorrow.' }, HttpStatus.TOO_MANY_REQUESTS);
