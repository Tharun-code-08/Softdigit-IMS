/**
 * Service notices from SoftDigit on the phone (Control Center release 9): the same `status/notices` the web app
 * shows: the latest published update of an incident affecting this workspace, and planned maintenance. The server
 * decides who is affected (from the session's workspace); the phone only formats and lets a notice be dismissed.
 */
export type IncidentStatus = 'INVESTIGATING' | 'IDENTIFIED' | 'MONITORING' | 'RESOLVED';
export type ServiceNotices = {
  incidents: { id: string; services: string[]; status: IncidentStatus; message: string; updatedAt: string }[];
  maintenance: { id: string; title: string; message: string; services: string[]; startsAt: string; endsAt: string; inProgress: boolean }[];
};
export type NoticeItem = { key: string; tone: 'warn' | 'info' | 'ok'; heading: string; text: string; meta: string };

export const STATUS_TEXT: Record<IncidentStatus, string> = {
  INVESTIGATING: 'We are looking into a problem',
  IDENTIFIED: 'We have found the cause and are fixing it',
  MONITORING: 'A fix is in place and we are watching it',
  RESOLVED: 'Resolved',
};

/** "5 Dec, 14:30" in the phone's time zone. */
export function noticeTime(iso: string): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/**
 * The notices to show, newest problem first, without dismissed ones. A key changes with each new update and when
 * maintenance starts, so a dismissed notice comes back when there is something new to say (same keys as the web).
 */
export function noticeItems(data: ServiceNotices | undefined, dismissed: ReadonlySet<string>): NoticeItem[] {
  if (!data) return [];
  const incidents = (Array.isArray(data.incidents) ? data.incidents : []).map<NoticeItem>((i) => ({
    key: `i:${i.id}:${i.updatedAt}`,
    tone: i.status === 'RESOLVED' ? 'ok' : 'warn',
    heading: STATUS_TEXT[i.status] ?? 'Service update',
    text: i.message,
    meta: `Updated ${noticeTime(i.updatedAt)}`,
  }));
  const maintenance = (Array.isArray(data.maintenance) ? data.maintenance : []).map<NoticeItem>((m) => ({
    key: `m:${m.id}:${m.inProgress ? 'now' : 'soon'}`,
    tone: m.inProgress ? 'warn' : 'info',
    heading: m.inProgress ? `Maintenance under way: ${m.title}` : `Planned maintenance: ${m.title}`,
    text: m.message,
    meta: `${noticeTime(m.startsAt)} to ${noticeTime(m.endsAt)}`,
  }));
  return [...incidents, ...maintenance].filter((n) => !dismissed.has(n.key));
}
