import { BadRequestException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { hrRefusal } from '../../common/auth/hr-office.service';
import { PayHidden } from '../../common/auth/hidden-pay';

/** Every refusal has a code. One about a field names it as the form does, so the page puts the sentence beside it. */
const wrong = (code: string, field: string, message: string) => new BadRequestException({ code, message, details: { field } });

export const badDocument = (message: string) => wrong('BAD_DOCUMENT', 'file', message);
export const coverAadhaar = () => wrong('COVER_AADHAAR', 'aadhaarCovered', 'Cover the first eight digits of an Aadhaar number first.');
export const tooManyDocuments = (most: number) => new BadRequestException({ code: 'TOO_MANY_DOCUMENTS', message: `One person can have ${most} documents. Delete one first.` });

export const noDocument = () => new NotFoundException({ code: 'NOT_FOUND', message: 'This document is not there any more.' });
export const documentsHidden = () => new PayHidden('Only the Owner sees the documents of this person.');
export const ownDocuments = () => hrRefusal('OWN_RECORD', 'This is your own record. Only the Owner can add, change or delete your documents.');

export const documentNotStored = () => new ServiceUnavailableException({ code: 'DOCUMENT_NOT_STORED', message: 'The document could not be saved. Try again.' });
export const documentNotRead = () => new ServiceUnavailableException({ code: 'DOCUMENT_NOT_READ', message: 'The document could not be opened. Try again.' });
