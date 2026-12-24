/** The answers of the document addresses, as planned. */
export type DocumentKind = 'ID_PROOF' | 'ADDRESS_PROOF' | 'BANK_PROOF' | 'APPOINTMENT_LETTER' | 'CONTRACT' | 'CERTIFICATE' | 'NOTICE_SIGNED' | 'BANK_YES_SIGNED' | 'OTHER';
export type EmployeeDocument = {
  id: string;
  /** Every change sends the one it was opened with. */
  version: number;
  kind: DocumentKind;
  /** Empty after deleting, because it can hold a name or a number. */
  title: string | null;
  endsOn: string | null;
  type: 'PDF' | 'JPEG' | 'PNG';
  size: number;
  addedBy: string | null;
  addedAt: string;
  deleted: { by: string | null; at: string; reason: string } | null;
};
export type NewDocument = {
  file: File;
  kind: DocumentKind;
  title?: string;
  endsOn?: string;
  aadhaarCovered?: boolean;
  /** Made once for each window, so pressing twice adds one document. */
  key: string;
};
