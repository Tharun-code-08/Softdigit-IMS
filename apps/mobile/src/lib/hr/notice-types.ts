/** The privacy notice of the company, as the server sends it (the website's hooks/use-hr-notice). Days are YYYY-MM-DD in the company's time zone. */

export type NoticeText = {
  text: string;
  textTamil: string | null;
  bankText: string;
  bankTextTamil: string | null;
  contactName: string;
  /** A phone number or an email address. */
  contactReach: string;
};
/** `version` goes up with every save, so that nobody writes over what somebody else saved in the meantime. */
export type NoticeDraft = NoticeText & { version: number };
export type PublishedNotice = NoticeText & {
  id: string;
  version: number;
  /** Goes up only when the bank text changed. The yes of a person belongs to it. */
  bankVersion: number;
  from: string;
  publishedBy: string | null;
  publishedAt: string;
};
/** `current`: the version in force. `coming`: one that has not started. */
export type NoticeState = { draft: NoticeDraft | null; current: PublishedNotice | null; coming: PublishedNotice | null; earlier: PublishedNotice[] };

/** Not read yet, read, not agreed, never asked or answered about the bank account, and a no there. */
export const NOTICE_STATES = ['NOT_YET', 'READ', 'NOT_AGREED', 'NO_BANK_YES', 'BANK_NO'] as const;
export type NoticePeopleState = (typeof NOTICE_STATES)[number];
export type NoticePerson = {
  employeeId: string;
  name: string;
  shop: string | null;
  /** The answer to the version in force. */
  answer: 'READ' | 'NOT_AGREED' | null;
  /** The version of the last answer, which can be an older one. */
  version: number | null;
  at: string | null;
  how: 'APP' | 'PAPER' | null;
  bank: 'YES' | 'NO' | null;
  /** Whether any bank detail is saved. An older server leaves it out. */
  hasAccount?: boolean;
};
export type PaperAnswer = { employeeId: string; noticeId: string; notice: boolean; bank: 'YES' | 'NO' | null; signedOn: string };
