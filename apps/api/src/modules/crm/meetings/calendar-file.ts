/**
 * Calendar files (iCalendar, RFC 5545): one meeting in a mail, or all of a person's for a calendar that asks for them.
 * Times are written in UTC, so that no calendar has to know a time zone of ours.
 */
export type CalendarEvent = {
  id: string;
  /** Higher after every change: a calendar ignores what is older than what it has. */
  sequence: number;
  title: string;
  startsAt: Date;
  endsAt: Date;
  /** A whole day, such as a visit without a time. */
  wholeDay?: boolean;
  changedAt: Date;
  place?: string | null;
  link?: string | null;
  cancelled?: boolean;
  organiser?: { name: string; email: string } | null;
  guest?: string | null;
};
/** REQUEST: an invitation that can be answered. CANCEL: it is off. PUBLISH: only to be shown. */
export type Method = 'REQUEST' | 'CANCEL' | 'PUBLISH';

const text = (value: string) => value.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r\n|\r|\n/g, '\\n');
/** A name between quotes: a quote or a line end in it would end the field. */
const quoted = (value: string) => `"${value.replace(/["\r\n]/g, ' ')}"`;
const utc = (date: Date) => `${date.toISOString().slice(0, 19).replace(/[-:]/g, '')}Z`;
const dayOnly = (date: Date) => date.toISOString().slice(0, 10).replace(/-/g, '');

/** No line is longer than 75 bytes, and no letter is cut in two. What goes on starts with a blank. */
export function folded(line: string): string {
  const parts: string[] = [];
  let [part, bytes] = ['', 0];
  for (const letter of line) {
    const size = Buffer.byteLength(letter);
    if (bytes + size > 75) {
      parts.push(part);
      [part, bytes] = [' ', 1];
    }
    part += letter;
    bytes += size;
  }
  return [...parts, part].join('\r\n');
}

function eventLines(event: CalendarEvent): string[] {
  const link = event.link && /^https?:\/\/\S+$/.test(event.link) ? event.link : null;
  return [
    'BEGIN:VEVENT',
    `UID:${event.id}@softdigit.crm`,
    `DTSTAMP:${utc(event.changedAt)}`,
    `SEQUENCE:${event.sequence}`,
    ...(event.wholeDay ? [`DTSTART;VALUE=DATE:${dayOnly(event.startsAt)}`, `DTEND;VALUE=DATE:${dayOnly(event.endsAt)}`] : [`DTSTART:${utc(event.startsAt)}`, `DTEND:${utc(event.endsAt)}`]),
    `SUMMARY:${text(event.title)}`,
    ...(event.place || link ? [`LOCATION:${text(event.place || link!)}`] : []),
    ...(link ? [`DESCRIPTION:${text(link)}`, `URL:${link}`] : []),
    ...(event.organiser ? [`ORGANIZER;CN=${quoted(event.organiser.name)}:mailto:${event.organiser.email}`] : []),
    ...(event.guest ? [`ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${event.guest}`] : []),
    `STATUS:${event.cancelled ? 'CANCELLED' : 'CONFIRMED'}`,
    ...(event.wholeDay ? ['TRANSP:TRANSPARENT'] : []),
    'END:VEVENT',
  ];
}

export function calendarFile(method: Method, events: CalendarEvent[], name?: string): string {
  return [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//SoftDigit//CRM//EN',
    'CALSCALE:GREGORIAN',
    `METHOD:${method}`,
    ...(name ? [`X-WR-CALNAME:${text(name)}`, 'REFRESH-INTERVAL;VALUE=DURATION:PT1H', 'X-PUBLISHED-TTL:PT1H'] : []),
    ...events.flatMap(eventLines),
    'END:VCALENDAR',
    '',
  ].map(folded).join('\r\n');
}
