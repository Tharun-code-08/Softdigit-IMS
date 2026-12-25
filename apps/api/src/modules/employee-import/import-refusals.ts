import { BadRequestException, ConflictException } from '@nestjs/common';
import type { CheckedFile } from './import-check';
import { MOST_PEOPLE } from './import-columns';

/** What is refused as a whole, each with its code. What is wrong in a row stands in the result of the check. */
const wrongFile = (code: string, message: string) => new BadRequestException({ code, message, details: { field: 'file' } });

export const noFile = () => wrongFile('BAD_FILE', 'Choose an Excel file that ends in .xlsx.');
export const badFile = (message: string) => wrongFile('BAD_FILE', message);
export const fileTooLarge = () => wrongFile('BAD_FILE', 'This file is larger than 2 MB. Split it into two.');
export const nobodyInFile = () => wrongFile('NO_PEOPLE', 'There is nobody in this file. Fill in one row for each person.');
export const tooManyPeople = (people: number) => wrongFile('TOO_MANY_PEOPLE', `This file has ${people} people. Use at most ${MOST_PEOPLE} in one file.`);

export const checkAgain = (checked: CheckedFile) => new ConflictException({ code: 'CHECK_AGAIN', message: 'Something changed here since the check. Look at the new result.', details: { checked } });
export const hasErrors = () => new ConflictException({ code: 'HAS_ERRORS', message: 'Correct the errors in the file first.' });
export const keyUsed = () => new ConflictException({ code: 'KEY_USED', message: 'Something went wrong. Check the file again.' });
