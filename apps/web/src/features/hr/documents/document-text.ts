import { addDays } from '../data/dates';
import type { StatusName } from '../ui/status';
import type { DocumentKind, EmployeeDocument } from './document-types';

export const DOCUMENT_KINDS: { value: DocumentKind; label: string }[] = [
  { value: 'ID_PROOF', label: 'ID proof' },
  { value: 'ADDRESS_PROOF', label: 'Address proof' },
  { value: 'BANK_PROOF', label: 'Bank proof' },
  { value: 'APPOINTMENT_LETTER', label: 'Appointment letter' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'CERTIFICATE', label: 'Certificate' },
  { value: 'NOTICE_SIGNED', label: 'Signed privacy notice' },
  { value: 'BANK_YES_SIGNED', label: 'Signed yes for the bank account' },
  { value: 'OTHER', label: 'Other' },
];
export const kindText = (kind: DocumentKind) => DOCUMENT_KINDS.find((entry) => entry.value === kind)!.label;
export const documentName = (document: EmployeeDocument) => document.title || kindText(document.kind);

/** Ends within 30 days, or is over. Nothing to say about the others. */
export function endStatus({ endsOn, deleted }: EmployeeDocument, today: string): StatusName | null {
  if (!endsOn || deleted) return null;
  if (endsOn < today) return 'expired';
  return endsOn <= addDays(today, 30) ? 'ends-soon' : null;
}

export const FILE_TYPES = { 'application/pdf': 'PDF', 'image/jpeg': 'JPEG', 'image/png': 'PNG' } as const;
export const MOST_BYTES = 5 * 1024 * 1024;

/** Why this file cannot be added. The server looks at the content too. */
export function fileProblem(file: File): string {
  if (!(file.type in FILE_TYPES)) return 'Choose a PDF, JPEG or PNG file.';
  if (file.size > MOST_BYTES) return 'This file is larger than 5 MB. Choose a smaller one.';
  return '';
}
