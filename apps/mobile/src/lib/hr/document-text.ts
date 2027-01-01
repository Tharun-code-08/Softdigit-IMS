import { addDays, formatDay } from '@/lib/hr/dates';
import type { DocumentKind, EmployeeDocument } from '@/lib/hr/document-types';
import { formatSize } from '@/lib/hr/file-kinds';
import { dayOf } from '@/lib/hr/job-text';
import type { StatusName } from '@/lib/hr/status-words';

/** The papers in a staff record, in words. The website's features/hr/documents, document-text and DocumentsTab. */
export const DOCUMENT_KINDS = [
  { value: 'ID_PROOF', label: 'ID proof' },
  { value: 'ADDRESS_PROOF', label: 'Address proof' },
  { value: 'BANK_PROOF', label: 'Bank proof' },
  { value: 'APPOINTMENT_LETTER', label: 'Appointment letter' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'CERTIFICATE', label: 'Certificate' },
  { value: 'NOTICE_SIGNED', label: 'Signed privacy notice' },
  { value: 'BANK_YES_SIGNED', label: 'Signed yes for the bank account' },
  { value: 'OTHER', label: 'Other' },
] as const satisfies readonly { value: DocumentKind; label: string }[];

/** A newer server can have another kind. */
export const kindText = (kind: DocumentKind): string => DOCUMENT_KINDS.find(({ value }) => value === kind)?.label ?? 'Document';
export const documentName = ({ title, kind }: Pick<EmployeeDocument, 'title' | 'kind'>) => title || kindText(kind);

/** Ends within 30 days, or is over. Nothing to say about the others. */
export function endStatus({ endsOn, deleted }: Pick<EmployeeDocument, 'endsOn' | 'deleted'>, today: string): StatusName | null {
  if (!endsOn || deleted) return null;
  if (endsOn < today) return 'expired';
  return endsOn <= addDays(today, 30) ? 'ends-soon' : null;
}

/** As the server sends them: newest first, deleted ones last. Of somebody who has left the oldest come first, to look through what can go. */
export function inOrder(documents: readonly EmployeeDocument[], hasLeft: boolean): EmployeeDocument[] {
  if (!hasLeft) return [...documents];
  return [...documents.filter(({ deleted }) => !deleted).reverse(), ...documents.filter(({ deleted }) => deleted)];
}

/** What stands below the name: who deleted it and why, or what it is when the title does not say it, and until when it holds. */
export function aboutDocument({ title, kind, endsOn, deleted }: EmployeeDocument): string {
  if (deleted) return `Deleted by ${deleted.by ?? 'the system'} on ${formatDay(dayOf(deleted.at))}: ${deleted.reason}`;
  return [title ? kindText(kind) : null, endsOn ? `Ends on ${formatDay(endsOn)}` : null].filter(Boolean).join(' · ');
}

export const documentFacts = ({ endsOn, type, size, addedAt, addedBy, deleted }: EmployeeDocument): { label: string; value: string }[] => [
  ...(deleted ? [] : [{ label: 'End date', value: endsOn ? formatDay(endsOn) : 'None' }]),
  { label: 'File', value: `${type}, ${formatSize(size)}` },
  { label: 'Added', value: [formatDay(dayOf(addedAt)), addedBy].filter(Boolean).join(', ') },
];

const ENDINGS: Record<EmployeeDocument['type'], string> = { PDF: 'pdf', JPEG: 'jpg', PNG: 'png' };
/** Without the title: the app that opens the file keeps its name, and a title can hold a number. */
export const fileNameOf = ({ kind, type }: Pick<EmployeeDocument, 'kind' | 'type'>) => `${kindText(kind)}.${ENDINGS[type]}`;

export const DOCUMENT_TEXT = {
  none: 'No documents yet',
  addSome: 'Add an ID, an appointment letter or a certificate.',
  onlyOwnerAdds: 'Only the Owner can add documents here.',
  nobodyAdded: 'Nobody has added one.',
  whoSees: 'Only the Owner, HR and whoever the Owner lets see bank and ID numbers have this list. Opening a file is recorded in the change history.',
  own: 'This is your own record. Only the Owner can add, change or delete your documents.',
  aadhaar: 'The first eight digits of an Aadhaar number are covered on this file.',
  otherId: 'Take another ID than Aadhaar if the person has one.',
  noMedical: 'Do not add medical papers. These files are for the Owner, HR and whoever the Owner lets see bank and ID numbers.',
  storageFull: 'The storage of your company is full, so nothing was added. Delete files that are not needed, or ask the Owner for more storage.',
  deleting: 'The file and its title go. The list keeps what kind it was, who added it, who deleted it and why. A copy can stay in a backup of the server until that backup is replaced.',
  recorded: 'Opening it is recorded in the change history.',
};
export const leftText = (name: string) => `${name} has left, so the oldest documents come first. Nothing is deleted by itself: delete what is not needed any more.`;
