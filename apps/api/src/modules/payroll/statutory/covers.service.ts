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
import { seesOwnersRuns } from '../run/whose-month';
import { formatDay } from '../pay-lines';
import { monthsLater, monthText } from '../pay-months';
import { acceptProposals, assertMayDecide, changePerson, logDecided, mayDecide } from './change-person';
import { loadCoverFacts, monthAsked, openFor, taxCompanyOf, taxPersonOf } from './cover-facts';
import { coverSpan, esiIn, later, openCovers, pfIn } from './covers';
import type { AcceptCoversDto, CoversAcceptedDto, CoversDto, CoversQuery } from './employee-pay.dto';
import { fullMonth, shownOpen } from './pay-view';
import { loadTaxFacts } from './tax-facts';
import { keptMove, openTaxIn, taxLink } from './tax-view';

/** Who is in PF and in ESI, and whose professional tax waits for a decision, for the whole company. */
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
    const seesAll = isOwnerOrHr(user);
    // Who is free from it or pays nothing is told to nobody else, not even by an empty answer.
    const taxes = seesAll ? await loadTaxFacts(this.prisma, companyId, monthsLater(today, -1)) : null;

    const all = people.filter((person) => !isPayHiddenFrom(user, person)).flatMap((person) => {
      const { from, to } = coverSpan(monthAsked(openFor(user, company, person), month, today), today);
      if (!workingPeriod(person, from, null)) return [];
      const now = later(from, monthsLater(today, 0));
      const { wholeMonth } = fullMonth(person, company, later(from, today));
      const open = seesAll ? openCovers(person, company, from, to) : { pf: null, esi: null };
      const esi = esiIn(person.esi, now);
      const taxed = taxes && { person: taxPersonOf(person, taxes), company: taxCompanyOf(company, taxes, from) };
      const tax = taxed && openTaxIn(taxed.person, taxed.company, { from, to }, today);
      // Only the Owner chooses this one, so nobody else is told more of it. What a place misses anybody can put right.
      const isLeftToOwner = !!tax?.settled && tax.open === 'NO_INCOME';
      const asksOwner = isLeftToOwner && !seesOwnersRuns(user);
      const move = tax && !asksOwner ? keptMove(taxed.person, taxed.company, tax.halfYear, today) : null;
      return [{
        employee: { id: person.id, name: person.name, employeeCode: person.employeeCode },
        version: seesAll ? (person.statutory?.version ?? 0) : 0,
        mayDecide: mayDecide(user, rules, person),
        // Only the Owner gets this far with one.
        ...(person.payHiddenAt && { isPayHidden: true }),
        pay: wholeMonth?.pay ?? null, wages: wholeMonth?.wages ?? null, hours: wholeMonth?.hours ?? null,
        pf: company.pfSince && { now: pfIn(person.pf, now)?.cover ?? null, open: shownOpen(open.pf) },
        // Only the Owner and HR are told about ESI, as on the page of the person.
        esi: seesAll && company.esiSince ? { now: esi?.cover ?? null, until: esi?.until ? formatDay(esi.until) : null, open: shownOpen(open.esi) } : null,
        tax: tax && {
          halfYear: formatDay(tax.halfYear), open: tax.open!, amount: tax.open === 'CONFIRM' ? tax.proposal : null, notBefore: move && monthText(move.notBefore), why: isLeftToOwner && !asksOwner ? 'Your own run of a later month took a part of it.' : tax.why,
          // The pay of the year before is entered or replaced by a choice on the tab of the person.
          link: tax.open === 'NO_INCOME' ? null : taxLink(tax, taxed.company, () => null), ...(asksOwner && { asksOwner }),
        },
      }];
    });
    const undecided = all.filter(({ pf, esi, tax }) => pf?.open || esi?.open || tax);
    return { month: monthText(monthAsked(company, month, today)), people: show === 'open' ? undecided : all, open: undecided.length, tellsEsi: seesAll };
  }

  /** One person after the other, so somebody who cannot be saved stops nobody else. */
  async accept(user: RequestUser, { people }: AcceptCoversDto): Promise<CoversAcceptedDto> {
    assertMayDecide(await this.hrOffice.rulesFor(user));
    const services = { prisma: this.prisma, hrOffice: this.hrOffice };
    const left: CoversAcceptedDto['left'] = [];
    let saved = 0;
    for (const { employeeId, version, ...shown } of people) {
      try {
        const written = await changePerson(services, user, employeeId, version, (tx, now) => acceptProposals(tx, user, now, shown));
        if (written.length) {
          saved += 1;
          await logDecided(this.audit, user, written).catch((error: unknown) => this.logFailure('No audit line for a decision', employeeId, error));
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
    this.logger.error(`${what} about PF, ESI or professional tax of employee ${employeeId}: ${[name, code].filter(Boolean).join(' ')}`);
  }
}
