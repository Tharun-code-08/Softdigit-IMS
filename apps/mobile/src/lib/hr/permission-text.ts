import { lengthText } from '@/lib/hr/day-text';

/** "2 h 30 min, 30 min unpaid". The website's features/hr/permission/permission-text. */
export const minutesText = (minutes: number, unpaid: number) => `${lengthText(minutes)}${!unpaid ? '' : unpaid === minutes ? ', unpaid' : `, ${lengthText(unpaid)} unpaid`}`;
