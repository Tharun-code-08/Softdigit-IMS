import { BadRequestException, ConflictException, ForbiddenException, HttpException, HttpStatus, NotFoundException } from '@nestjs/common';

/** Why a step with the privacy notice is refused. The website and the HR app read the code, people read the message. */
export const noticeOff = () => new ForbiddenException({ code: 'NOT_SWITCHED_ON', message: 'The privacy notice is not switched on for your company yet.' });
export const signedInOnly = () => new ForbiddenException({ code: 'SIGNED_IN_PERSON_ONLY', message: 'The privacy notice can be changed only by a signed-in person of the company.' });

export const changedMeanwhile = (by: string | null, at: Date | null) =>
  new ConflictException({ code: 'CHANGED_MEANWHILE', message: `${by ?? 'Somebody else'} has changed the draft in the meantime. Load it again.`, details: { by, at: at?.toISOString() ?? null } });
export const noDraft = () => new NotFoundException({ code: 'NO_DRAFT', message: 'There is no draft to publish.' });
export const notFinished = (field: string, message: string) => new BadRequestException({ code: 'NOTICE_NOT_FINISHED', message, details: { field } });
export const badFirstDay = () => new BadRequestException({ code: 'BAD_FIRST_DAY', message: 'Choose a day from today up to one year ahead.', details: { field: 'from' } });
export const alreadyComing = (version: number) => new ConflictException({ code: 'NOTICE_COMING', message: `Version ${version} is coming already. Take it back first, or wait until it has started.` });
export const noticeNotFound = () => new NotFoundException({ code: 'NOTICE_NOT_FOUND', message: 'This version of the notice was not found.' });
export const noticeStarted = () => new ConflictException({ code: 'NOTICE_STARTED', message: 'This version has started. Publish a new one instead.' });
export const draftExists = () => new ConflictException({ code: 'DRAFT_EXISTS', message: 'There is another draft with text. Publish it or empty it first.' });
export const alreadyAnswered = () => new ConflictException({ code: 'NOTICE_ANSWERED', message: 'Somebody has signed this version on paper already, so it stays.' });

export const nothingSigned = () => new BadRequestException({ code: 'NOTHING_SIGNED', message: 'Say what was signed: the notice, the bank account or both.', details: { field: 'notice' } });
export const signedTooEarly = (version: number, day: string) =>
  new BadRequestException({ code: 'SIGNED_TOO_EARLY', message: `Version ${version} was published on ${day}. Choose that day or a later one.`, details: { field: 'signedOn' } });
export const signedTooLate = () => new BadRequestException({ code: 'SIGNED_TOO_LATE', message: 'Choose today or an earlier day.', details: { field: 'signedOn' } });
export const noSuchEmployee = () => new NotFoundException({ code: 'EMPLOYEE_NOT_FOUND', message: 'Employee not found.' });

export const bankYesMissing = (message = 'This person has not said yes to the present text about the bank account. Record the yes first, then enter the account.') =>
  new ConflictException({ code: 'BANK_YES_MISSING', message });

export const noAnswer = () => new BadRequestException({ code: 'NO_ANSWER', message: 'Send an answer to the notice, to the bank account or to both.' });
export const answerKeyUsed = () => new ConflictException({ code: 'KEY_USED', message: 'This answer was sent before with other content.' });
export const noticeChanged = () => new ConflictException({ code: 'NOTICE_CHANGED', message: 'There is a newer version of the notice. Read that one.' });
export const bankOnPaper = () => new ConflictException({ code: 'BANK_ON_PAPER', message: 'HR takes this answer on paper. Talk to HR.' });
export const tooManyAnswers = () => new HttpException({ code: 'TOO_MANY', message: 'There are too many answers for one day. Try again tomorrow.' }, HttpStatus.TOO_MANY_REQUESTS);
