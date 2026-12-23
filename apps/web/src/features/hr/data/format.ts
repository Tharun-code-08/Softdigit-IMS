import { addDays, formatDate, formatDayShort, formatRange } from './dates';
import type { HrRequest } from './types';

/** "Today, 10:16", "Mon, 18:02", or "14 Dec" once it is a week old. */
export function formatSent(at: string, today: string) {
  const [date, time] = at.split('T');
  if (date === today) return `Today, ${time}`;
  return date > addDays(today, -7) ? `${formatDayShort(date).slice(0, 3)}, ${time}` : formatDate(date).slice(0, -5);
}
export const formatStamp = (at: string) => `${formatDate(at.slice(0, 10))}, ${at.slice(11, 16)}`;
export const countDays = (days: number) => (days === 1 ? '1 day' : `${days} days`);

export const REQUEST_KIND = { leave: 'Leave', permission: 'Permission', correction: 'Correction' } as const;

export function requestDetails(request: HrRequest) {
  if (request.kind === 'leave') return `${request.type}, ${formatRange(request.from, request.to)}, ${countDays(request.days)}`;
  if (request.kind === 'permission') return `${formatDayShort(request.date)}, ${request.from} to ${request.to}`;
  return `${formatDayShort(request.date)}, ${request.what} ${request.time}`;
}
export function requestSentence(request: HrRequest) {
  if (request.kind === 'leave') {
    const [from, to] = [formatDayShort(request.from), formatDayShort(request.to)];
    const range = request.from === request.to ? from : request.from.slice(0, 7) === request.to.slice(0, 7) ? `${from.slice(0, -4)} to ${to}` : `${from} to ${to}`;
    return `${countDays(request.days)} of ${request.type} leave for ${request.name}, ${range}.`;
  }
  if (request.kind === 'permission') return `Permission for ${request.name}, ${requestDetails(request)}.`;
  return `Correction for ${request.name}, ${requestDetails(request)}.`;
}
