import type { DocumentKind, EmployeeDocument } from '@/lib/hr/document-types';
import type { PickedFile } from '@/lib/hr/pick-file';

/** The windows of a paper in a staff record: what is typed, what is wrong with it, and what is sent. The website's features/hr/documents/DocumentDialogs. */

/** `endsOn`: null for no end date, and '' while it is asked for and not chosen. */
export type NewDocumentForm = { file: PickedFile | null; kind: DocumentKind | ''; aadhaarCovered: boolean; title: string; endsOn: string | null };

/** `replaces`: the old one, of which the new one has the kind and the title. Its end date is another one, so that is asked for. */
export const newDocument = (replaces: EmployeeDocument | null): NewDocumentForm =>
  ({ file: null, kind: replaces?.kind ?? '', aadhaarCovered: false, title: replaces?.title ?? '', endsOn: replaces?.endsOn ? '' : null });

type Problems = Record<string, string>;
const endProblem = (endsOn: string | null): Problems => (endsOn === '' ? { endsOn: 'Choose the end date.' } : {});

export function newDocumentProblems({ file, kind, aadhaarCovered, endsOn }: NewDocumentForm): Problems {
  return {
    ...(file ? {} : { file: 'Choose a file.' }),
    ...(kind ? {} : { kind: 'Choose what it is.' }),
    ...(kind === 'ID_PROOF' && !aadhaarCovered ? { aadhaarCovered: 'Tick that the Aadhaar number is covered.' } : {}),
    ...endProblem(endsOn),
  };
}

/** What goes with the file. A form sends all of it as text. */
export const newDocumentFields = ({ kind, aadhaarCovered, title, endsOn }: NewDocumentForm): Record<string, string> => ({
  kind,
  ...(title.trim() ? { title: title.trim() } : {}),
  ...(endsOn ? { endsOn } : {}),
  ...(kind === 'ID_PROOF' ? { aadhaarCovered: String(aadhaarCovered) } : {}),
});

/** `document`: the one that was opened, or after "Reload" the one of now. */
export type DocumentForm = { document: EmployeeDocument; title: string; endsOn: string | null };
export const documentFormOf = (document: EmployeeDocument): DocumentForm => ({ document, title: document.title ?? '', endsOn: document.endsOn });
export const documentProblems = ({ endsOn }: Pick<DocumentForm, 'endsOn'>): Problems => endProblem(endsOn);
export const documentChange = ({ document: { version }, title, endsOn }: DocumentForm) => ({ version, title: title.trim() || null, endsOn });

/** What stands in the list for an old one when a new one took its place. */
export const REPLACED = 'Replaced by a newer one';
export const deleteProblems = (reason: string): Problems => (reason.trim() ? {} : { reason: 'Write why. The reason stays in the list.' });
