/** A paper in a staff record as the server sends it (the website's hooks/use-employee-documents). The file itself comes only when it is opened. */
export type DocumentKind = 'ID_PROOF' | 'ADDRESS_PROOF' | 'BANK_PROOF' | 'APPOINTMENT_LETTER' | 'CONTRACT' | 'CERTIFICATE' | 'NOTICE_SIGNED' | 'BANK_YES_SIGNED' | 'OTHER';

export type EmployeeDocument = {
  id: string;
  /** Goes up with every change. Every change sends the one it was opened with. */
  version: number;
  kind: DocumentKind;
  /** Empty after deleting, because it can hold a name or a number. */
  title: string | null;
  /** A day, YYYY-MM-DD. */
  endsOn: string | null;
  type: 'PDF' | 'JPEG' | 'PNG';
  size: number;
  addedBy: string | null;
  /** A moment, not a day. */
  addedAt: string;
  deleted: { by: string | null; at: string; reason: string } | null;
};
