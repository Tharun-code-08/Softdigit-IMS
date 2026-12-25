import { oneFileUpload } from '../upload/one-file-upload';
import { fileTooLarge, MAX_IMPORT_BYTES } from './list-file';

/** How a list of people from Excel arrives over HTTP, and what the documentation of an address says about it. */
export const ListUpload = oneFileUpload('file', MAX_IMPORT_BYTES, fileTooLarge);
export const LIST_FILE = { type: 'object', required: ['file'], properties: { file: { type: 'string', format: 'binary', description: 'An .xlsx of at most 2 MB and 500 people' } } };
export const WRONG_LIST = 'BAD_FILE, NO_PEOPLE, TOO_MANY_PEOPLE: the file as a whole, with details.field "file". What is wrong in a row stands in the answer of the check.';
