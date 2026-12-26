import type { HrEsiCoverKind, HrPfCoverKind } from '@prisma/client';
import type { PayMonth } from '../month-pay';
import { partPays, type MonthPart } from '../month/month-lines';
import { coversIn, employedIn, type MonthCompany, type MonthPerson, type Problem } from '../month/person-month';
import type { Proposal } from '../statutory/covers';

/**
 * A month on trial, before the new payroll starts. What would stop a run stops nothing here: it is worked out in the most careful
 * way, and a sentence beside the person says how. No database here, and nothing of it is kept.
 */

/** What the server proposes for the month, as on the page "PF and ESI". Null: there is nothing to decide. */
type Proposed = { pf: Proposal<HrPfCoverKind> | null; esi: Proposal<HrEsiCoverKind> | null };
/** Works it out from these parts of the pay. A part without a kind has one here, or nobody could say which wages count. */
export type Propose = (parts: MonthCompany['parts']) => Proposed;
export type Assumed = { person: MonthPerson; company: MonthCompany; said: Problem[] };

const PF_WAYS: Record<HrPfCoverKind, string> = { PF_AND_PENSION: 'in PF and in the pension scheme', PF_ONLY: 'in PF, without the pension scheme', OUT: 'without PF' };
const ESI_WAYS: Record<HrEsiCoverKind, string> = { IN: 'in ESI', UNTIL_PERIOD_END: 'in ESI', OUT: 'without ESI' };
const undecided = (way: string, isProposed: boolean) => `Not decided yet. Worked out ${way}${isProposed ? ', as proposed' : ''}.`;

/** `tellsFacts`: as in personMonth. Others are told that something is open, and not what. */
export function assumed(person: MonthPerson, company: MonthCompany, month: PayMonth, propose: Propose, tellsFacts = true): Assumed {
  const employed = employedIn(person, month);
  if (!employed) return { person, company, said: [] };
  const said: Problem[] = [];
  const salary = `/hr/employees/${person.id}?tab=salary`;
  const say = (code: Problem['code'], text: string, link: string) => said.push({ code, text, link });

  const parts = new Map(company.parts);
  const leftOut = new Set<string>();
  const pays = partPays(person.lines, company.parts, employed);
  const typedIds = person.inputs.flatMap(({ componentId }) => componentId ?? []);
  const used = [...new Set([...pays.map(({ part }) => part.id), ...typedIds])].flatMap((id): MonthPart | [] => company.parts.get(id) ?? []);
  for (const part of used) {
    if (part.kind === 'OLD_STATUTORY') leftOut.add(part.id);
    else if (part.kind) continue;
    else if (part.type === 'EARNING') {
      parts.set(part.id, { ...part, kind: 'OTHER', wageGroup: 'FULL' });
      say('PART_NOT_SET', `${part.name} has no kind yet. Here it counts in full for PF and ESI.`, '/hr/payroll/components');
    } else {
      leftOut.add(part.id);
      say('PART_NOT_SET', `${part.name} has no kind yet, so it is left out here.`, '/hr/payroll/components');
    }
  }
  for (const { part, payType } of pays) {
    if (part.type !== 'DEDUCTION' || payType !== 'HOURLY' || leftOut.has(part.id)) continue;
    leftOut.add(part.id);
    say('HOURLY_DEDUCTION', `${part.name} is typed per hour, so it is left out here.`, salary);
  }

  const proposed = propose(parts);
  const now = coversIn(person, company, month, employed.last);
  const covers: Pick<MonthPerson, 'pfCovers' | 'esiCovers'> = { pfCovers: person.pfCovers, esiCovers: person.esiCovers };
  const notDecided: string[] = [];
  if (!now.pf) {
    const cover = proposed.pf?.cover ?? 'OUT';
    covers.pfCovers = [{ month: month.start, cover, employeeOn: 'CEILING', employerOn: 'CEILING', proposed: null }];
    notDecided.push(undecided(PF_WAYS[cover], !!proposed.pf?.cover));
  }
  if (!now.esi) {
    const cover = proposed.esi?.cover ?? 'OUT';
    covers.esiCovers = [{ month: month.start, cover, until: proposed.esi?.until ?? null, proposed: null }];
    notDecided.push(undecided(ESI_WAYS[cover], !!proposed.esi?.cover));
  }
  if (tellsFacts) for (const text of notDecided) say('NOT_DECIDED', text, salary);
  else if (notDecided.length) say('NOT_DECIDED', `Something about ${person.name} is not decided yet. The Owner and HR see what it is.`, salary);

  const stays = ({ componentId }: { componentId: string | null }) => !componentId || !leftOut.has(componentId);
  return { person: { ...person, ...covers, lines: person.lines.filter(stays), inputs: person.inputs.filter(stays) }, company: { ...company, parts }, said };
}

/** What stands above the people. Null: nobody has said yet whether the company is registered. */
export function companyNotes({ pfRegistered, esiRegistered }: { pfRegistered: boolean | null; esiRegistered: boolean | null }): string[] {
  const open = [...(pfRegistered === null ? ['PF'] : []), ...(esiRegistered === null ? ['ESI'] : [])];
  return open.length ? [`Worked out without ${open.join(' and ')}.`] : [];
}
