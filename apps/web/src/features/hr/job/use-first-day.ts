import { useClosesMonths, useClosingMonths } from '@/hooks/use-hr-months';
import { firstDayToChange } from './job-text';

/** The first day that the Owner and HR can still change. Until the months are known that of last month. */
export function useFirstDay(today: string): string {
  return firstDayToChange(today, useClosingMonths(useClosesMonths()).data);
}
