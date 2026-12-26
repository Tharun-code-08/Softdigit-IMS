import { Injectable } from '@nestjs/common';
import { HrOffice } from '../../common/auth/hr-office.service';
import type { RequestUser } from '../../common/types/request-user';
import { clampTake } from '../../common/utils/pagination';
import { PrismaService } from '../../prisma/prisma.service';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { PersonDto } from './attendance.dto';
import { openClock } from './extra-days';
import { timesOf, type ExtraTime } from './extra-time';
import type { ExtraKind, ListExtraDto } from './extra.dto';
import { loadExtra } from './extra.loader';
import { holidayWorkOf, type HolidayWork } from './holiday-work';
import { listPeople, openForHr, personOf } from './people';
import { monthOf } from './person-days';

const PAGE = 60;
/** The days of so many people are worked out together: more at once would need much memory. */
const PEOPLE_AT_ONCE = 500;

export type ExtraRow = PersonDto & { kind: ExtraKind; canDecide: boolean; extra: ExtraTime | null; holidayWork: HolidayWork | null };
export type ExtraPage = { data: ExtraRow[]; meta: { nextCursor: string | null; limit: number; hasMore: boolean } };

/** Where a line stands: by the day, then by the name, for which `rank` is the place of the person among all. */
type Place = { date: string; rank: number; what: string };
const byPlace = (a: Place, b: Place) => (a.date === b.date ? a.rank - b.rank || (a.what < b.what ? -1 : a.what > b.what ? 1 : 0) : a.date < b.date ? -1 : 1);

/** The extra time and the work on holidays of a month, also what is settled. */
@Injectable()
export class ExtraService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly hrOffice: HrOffice,
  ) {}

  async list(user: RequestUser, { month, shopId, kind, cursor, take: asked }: ListExtraDto): Promise<ExtraPage> {
    const { companyId, office, now, timeZone } = await openForHr(this.prisma, this.hrOffice, user);
    const take = clampTake(asked ?? PAGE);
    const clock = await openClock(this.prisma, companyId, now, timeZone);
    const [from, to] = monthOf(parseDay(`${month}-01`));
    const today = parseDay(clock.today);
    const shopDay = to < today ? to : today;
    const people = await listPeople(this.prisma, companyId, { from, to, shopId, shopDay });

    const lines: { place: Place; row: ExtraRow }[] = [];
    const period = { from: `${month}-01`, to: formatDay(to) };
    for (let start = 0; start < people.length; start += PEOPLE_AT_ONCE) {
      const some = people.slice(start, start + PEOPLE_AT_ONCE);
      const viewOf = await loadExtra(this.prisma, { companyId, employeeIds: some.map(({ id }) => id), from, to, clock });
      for (const [index, listed] of some.entries()) {
        const found = viewOf.get(listed.id);
        // Deleted since the people were read.
        if (!found) continue;
        const { theirs, view } = found;
        const person = personOf(listed, theirs.person, shopDay);
        const isTheirs = office.isTheirs(listed);
        const add = (date: string, what: string, line: Pick<ExtraRow, 'kind' | 'extra' | 'holidayWork'>) =>
          lines.push({ place: { date, rank: start + index, what }, row: { ...person, ...line, canDecide: !isTheirs && !!view.days.get(date)?.isOpen } });
        if (kind !== 'HOLIDAY_WORK') for (const { extra } of timesOf(view, period)) add(extra.date, extra.part, { kind: 'EXTRA_TIME', extra, holidayWork: null });
        if (kind !== 'EXTRA_TIME') for (const { work } of holidayWorkOf(view, period)) add(work.date, 'HOLIDAY', { kind: 'HOLIDAY_WORK', extra: null, holidayWork: work });
      }
    }
    lines.sort((a, b) => byPlace(a.place, b.place));

    const after = cursor === undefined ? null : placeIn(cursor, people);
    const rest = after ? lines.filter(({ place }) => byPlace(place, after) > 0) : lines;
    const page = rest.slice(0, take);
    const hasMore = rest.length > take;
    return { data: page.map(({ row }) => row), meta: { nextCursor: hasMore ? cursorOf(page[take - 1]) : null, limit: take, hasMore } };
  }
}

const cursorOf = ({ place: { date, what }, row }: { place: Place; row: ExtraRow }) => `${date}|${what}|${row.employeeId}`;

/** Somebody who is gone since the last page has no place: then the day starts again, and no line is lost. */
function placeIn(cursor: string, people: { id: string }[]): Place {
  const [date, what, id] = cursor.split('|');
  return { date, what, rank: people.findIndex((one) => one.id === id) };
}
