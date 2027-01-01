import type { HrRequest } from '@/lib/hr/answer-request';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { NoticeText, PaperAnswer } from '@/lib/hr/notice-types';

/** What is sent about the privacy notice, and what is read again after it. The website's hooks/use-hr-notice. */
const PATH = '/hr-notice';

/** Approvals has who does not agree, HR home and the setup list count the answers, and a yes or no says whether an account can be entered. */
export const NOTICE_CHANGES = [hrKeys.notice, hrKeys.histories, hrKeys.attendance, hrKeys.payroll, hrKeys.home, hrKeys.setupList] as const;

/** `version`: of the draft that was opened, null when there was none. When somebody has saved another one since, nothing is saved. */
export const saveDraftRequest = (text: NoticeText, version: number | null): HrRequest => ({ method: 'PUT', path: `${PATH}/draft`, body: { ...text, version }, isOne: true });
/** `version`: of the draft that was on screen, so that nothing is published unread. */
export const publishRequest = (body: { from: string; version: number }): HrRequest => ({ path: `${PATH}/publish`, body, isOne: true });
/** A version that has not started becomes the draft again. */
export const takeBackNoticeRequest = (id: string): HrRequest => ({ path: `${PATH}/${encodeURIComponent(id)}/take-back`, isOne: true });
/** The same paper entered twice is kept once. */
export const signedOnPaperRequest = (answer: PaperAnswer): HrRequest => ({ path: `${PATH}/paper`, body: answer, isOne: true });
