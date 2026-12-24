/** The answers of the privacy notice addresses, as planned. Days are `YYYY-MM-DD`. */
export type NoticeText = {
  text: string;
  textTamil: string | null;
  bankText: string;
  bankTextTamil: string | null;
  contactName: string;
  /** A phone number or an email address. */
  contactReach: string;
};
export type NoticeDraft = NoticeText & { version: number };
export type Notice = NoticeText & {
  id: string;
  version: number;
  /** Goes up only when the bank text changed. The yes of a person belongs to it. */
  bankVersion: number;
  from: string;
  publishedBy: string | null;
  publishedAt: string;
};
export type NoticeState = { draft: NoticeDraft | null; current: Notice | null; coming: Notice | null; earlier: Notice[] };

/** Not read yet, read, not agreed, never asked or answered about the bank account, and a no there. */
export type PeopleFilter = 'NOT_YET' | 'READ' | 'NOT_AGREED' | 'NO_BANK_YES' | 'BANK_NO';
export type PersonAnswer = {
  employeeId: string;
  name: string;
  shop: string | null;
  /** The answer to the version in force. */
  answer: 'READ' | 'NOT_AGREED' | null;
  /** The newest version this person answered, which can be an older one. */
  version: number | null;
  at: string | null;
  how: 'APP' | 'PAPER' | null;
  bank: 'YES' | 'NO' | null;
};
export type PaperAnswer = { employeeId: string; noticeId: string; notice: boolean; bank: 'YES' | 'NO' | null; signedOn: string };
