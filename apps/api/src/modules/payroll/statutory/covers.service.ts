import { HttpException, Injectable, Logger } from '@nestjs/common';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { HrOffice, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import type { RequestUser } from '../../../common/types/request-user';
import { isWriteConflict } from '../../../common/utils/serializable-tx';
import { requireCompanyId } from '../../../common/utils/shop-scope';
import { companyToday } from '../../../common/utils/tenant-today';
import { PrismaService } from '../../../prisma/prisma.service';
import { AuditService } from '../../audit/audit.service';
import { workingPeriod } from '../../hr-setup/roster-day';
import { formatDay } from '../pay-lines';
import { monthsLater, monthText } from '../pay-months';
import { acceptProposals, assertMayDecide, changePerson, logDecided, mayDecide } from './change-person';
import { loadCoverFacts, monthAsked } from './cover-facts';
import { coverSpan, esiIn, later, openCovers, pfIn } from './covers';
import type { AcceptCoversDto, CoversAcceptedDto, CoversDto, CoversQuery } from './employee-pay.dto';
import { fullMonth, shownOpen } from './pay-view';

/** Who is in PF and in ESI, for the whole company. */
@Injectable()
export class CoversService {
  private readonly logger = new Logger(CoversService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly hrOffice: HrOffice,
  ) {}

  /** Everybody who works here from the month on that HR is asked about. */
  async list(user: RequestUser, { month, show }: CoversQuery): Promise<CoversDto> {
    const companyId = requireCompanyId(user);
    const rules = await this.hrOffice.rulesFor(user);
    const today = await companyToday(this.prisma, companyId);
    const { company, people } = await loadCoverFacts(this.prisma, companyId);
    const { from, to } = coverSpan(monthAsked(company, month, today), today);
    const thisMonth = monthsLater(today, 0);
    const now = later(from, thisMonth);
    const seesAll = isOwnerOrHr(user);

    const all = people.filter((person) => !isPayHiddenFrom(user, person) && workingPeriod(person, from, null)).map((person) => {
      const { wholeMonth } = fullMonth(person, company, later(from, today));
      const open = seesAll ? openCovers(person, company, from, to) : { pf: null, esi: null };
      // Everybody else hears of ESI as it is today, whatever month the list is about.
      const esi = esiIn(person.esi, seesAll ? now : thisMonth);
      return {
        employee: { id: person.id, name: person.name, employeeCode: person.employeeCode },
        version: seesAll ? (person.statutory?.version ?? 0) : 0,
        mayDecide: mayDecide(user, rules, person),
        pay: wholeMonth?.pay ?? null, wages: wholeMonth?.wages ?? null,
        pf: company.pfSince && { now: pfIn(person.pf, now)?.cover ?? null, open: shownOpen(open.pf) },
        esi: company.esiSince && {
          now: esi?.until && !seesAll ? 'IN' : (esi?.cover ?? null), until: esi?.until && seesAll ? formatDay(esi.until) : null, open: shownOpen(open.esi),
        },
      };
    });
    const undecided = all.filter(({ pf, esi }) => pf?.open || esi?.open);
    return { month: monthText(from), people: show === 'open' ? undecided : all, open: undecided.length };
  }

  /** One person after the other, so somebody who cannot be saved stops nobody else. */
  async accept(user: RequestUser, { people }: AcceptCoversDto): Promise<CoversAcceptedDto> {
    assertMayDecide(await this.hrOffice.rulesFor(user));
    const services = { prisma: this.prisma, hrOffice: this.hrOffice };
    const left: CoversAcceptedDto['left'] = [];
    let saved = 0;
    for (const { employeeId, version, ...shown } of people) {
      try {
        if (await changePerson(services, user, employeeId, version, (tx, now) => acceptProposals(tx, user, now, shown))) {
          saved += 1;
          await logDecided(this.audit, user, employeeId).catch((error: unknown) => this.logFailure('No audit line for a decision', employeeId, error));
        }
      } catch (error) {
        if (error instanceof HttpException) left.push({ employeeId, text: error.message });
        else if (isWriteConflict(error)) left.push({ employeeId, text: 'Somebody else changed something at the same moment. Try again.' });
        else {
          this.logFailure('No decision', employeeId, error);
          left.push({ employeeId, text: 'This could not be finished. Load the list again.' });
        }
      }
    }
    return { saved, left };
  }

  /** Without the message of the error: that of the database can hold the values of a row. */
  private logFailure(what: string, employeeId: string, error: unknown) {
    const { name, code } = error as { name?: string; code?: string };
    this.logger.error(`${what} about PF and ESI of employee ${employeeId}: ${[name, code].filter(Boolean).join(' ')}`);
  }
}
