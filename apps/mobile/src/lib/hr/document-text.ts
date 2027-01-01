/** The kinds of documents in a staff record, from the website's features/hr/documents/document-text. */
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
] as const;
