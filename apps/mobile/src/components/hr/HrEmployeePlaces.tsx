import type { ComponentType } from 'react';
import { HrNoticeAnswer } from '@/components/hr/HrNoticeAnswer';

/** A part of the page of one person that is made with another part of HR. It asks for its own rights and has no scrolling of its own. */
type Place = ComponentType<{ employeeId: string; name: string }> | null;

/** Each stands on the page as soon as it is named here. Until then the page leads to the website for it. */
export const EMPLOYEE_PLACES: {
  /** Balances and requests. On the page employee-leave. */
  leave: Place;
  /** How this person checks in. On the page employee-login. */
  checkInWay: Place;
  /** The registered picture of the face check. On the page employee-login. */
  faceCheck: Place;
  /** What this person answered to the privacy notice. On the page employee-login, in a company that has the notice. */
  noticeAnswer: Place;
} = { leave: null, checkInWay: null, faceCheck: null, noticeAnswer: HrNoticeAnswer };
