import { ConflictException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';

/** Every refusal has a code. The HR app reads those of its own two addresses. */
const conflict = (code: string, message: string) => new ConflictException({ code, message });

export const noRun = () => new NotFoundException('Payroll run not found');
export const payslipNotFound = () => new NotFoundException({ code: 'PAYSLIP_NOT_FOUND', message: 'This payslip is not there.' });
export const payslipTakenBack = () => conflict('PAYSLIP_TAKEN_BACK', 'This payslip is being corrected. A new one will come.');

export const simpleRun = () => conflict('RUN_IS_SIMPLE', 'This run belongs to the payroll of before. It has no payslips to release.');
export const notApproved = () => conflict('RUN_NOT_APPROVED', 'Payslips can be released once the run is approved.');
export const notFrozen = () => conflict('RUN_NOT_READY', 'What is printed on these payslips was not kept at the review. Send the run back to draft, and for review again.');

export const notReleased = () => conflict('NOT_RELEASED', 'This payslip is not released yet, or was taken back.');
export const pdfNotReady = () => conflict('PDF_NOT_READY', 'The PDF is being made. Try again in a minute.');
export const pdfNotRead = () => new ServiceUnavailableException({ code: 'PDF_NOT_READ', message: 'The payslip could not be opened. Try again.' });

export const noAddress = () => conflict('NO_EMAIL', 'There is no email address in the record of this person.');
export const otherAddress = () => conflict('EMAIL_CHANGED', 'The email address of this person is another one now. Look at it and confirm it again.');
export const notSent = () => new ServiceUnavailableException({ code: 'EMAIL_NOT_SENT', message: 'The email could not be sent. Try again.' });
