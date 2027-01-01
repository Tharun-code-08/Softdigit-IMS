import { calendarFile, folded, type CalendarEvent } from './calendar-file';

const meeting = (more: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: 'm1', sequence: 2, title: 'Site visit', startsAt: new Date('2027-01-05T05:00:00Z'), endsAt: new Date('2027-01-05T05:30:00Z'), changedAt: new Date('2027-01-02T10:11:12.345Z'), ...more,
});
const lines = (file: string) => file.replace(/\r\n /g, '').split('\r\n');

describe('the calendar file of a meeting', () => {
  it('says when, where and who, in words every calendar reads', () => {
    const file = calendarFile('REQUEST', [meeting({ place: 'Shop, 1st floor; ring the bell', link: 'https://meet.example/abc', organiser: { name: 'Priya "P" S', email: 'shop@mail.test' }, guest: 'ravi@example.com' })]);
    expect(lines(file)).toEqual([
      'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SoftDigit//CRM//EN', 'CALSCALE:GREGORIAN', 'METHOD:REQUEST', 'BEGIN:VEVENT', 'UID:m1@softdigit.crm', 'DTSTAMP:20270102T101112Z', 'SEQUENCE:2',
      'DTSTART:20270105T050000Z', 'DTEND:20270105T053000Z', 'SUMMARY:Site visit', 'LOCATION:Shop\\, 1st floor\\; ring the bell', 'DESCRIPTION:https://meet.example/abc', 'URL:https://meet.example/abc',
      'ORGANIZER;CN="Priya  P  S":mailto:shop@mail.test', 'ATTENDEE;ROLE=REQ-PARTICIPANT;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:ravi@example.com', 'STATUS:CONFIRMED', 'END:VEVENT', 'END:VCALENDAR', '',
    ]);
  });

  it('a title cannot add lines of its own', () => {
    const file = calendarFile('PUBLISH', [meeting({ title: 'Tea\r\nATTENDEE:mailto:x@example.com', link: 'javascript:alert(1)' })]);
    expect(lines(file)).toContain('SUMMARY:Tea\\nATTENDEE:mailto:x@example.com');
    expect(file).not.toContain('javascript');
  });

  it('a cancelled one says so, and a whole day has no time', () => {
    expect(lines(calendarFile('CANCEL', [meeting({ cancelled: true })]))).toEqual(expect.arrayContaining(['METHOD:CANCEL', 'STATUS:CANCELLED']));
    expect(lines(calendarFile('PUBLISH', [meeting({ wholeDay: true, startsAt: new Date('2027-01-05'), endsAt: new Date('2027-01-06') })]))).toEqual(expect.arrayContaining(['DTSTART;VALUE=DATE:20270105', 'DTEND;VALUE=DATE:20270106', 'TRANSP:TRANSPARENT']));
  });

  it('folds by bytes and cuts no letter in two', () => {
    const line = `SUMMARY:${'நாற்காலி '.repeat(12)}😀`;
    const parts = folded(line).split('\r\n');
    expect(parts.length).toBeGreaterThan(2);
    for (const part of parts) expect(Buffer.byteLength(part)).toBeLessThanOrEqual(75);
    expect(parts.map((part, i) => (i === 0 ? part : part.slice(1))).join('')).toBe(line);
    expect(folded('x'.repeat(75))).toBe('x'.repeat(75));
  });
});
