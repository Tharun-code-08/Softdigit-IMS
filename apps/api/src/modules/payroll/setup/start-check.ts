import type { HrPayroll, PayrollRunStatus, PayType } from '@prisma/client';
import type { RuleLine } from '../../hr-settings/company-rules';
import { lawOn, TAMIL_NADU, type LawRow } from '../../hr-settings/law-values';
import { byName, type Named } from '../../hr-setup-list/setup-facts';
import { counted, names, who } from '../../hr-setup-list/setup-lines';
import { inWords } from '../../hr-setup/refusals';
import { shopOn, workingPeriod, type Employment, type RosterPerson } from '../../hr-setup/roster-day';
import { versionOn } from '../../hr-setup/shift-times';
import { dayBefore, paidDays, type PayLineSpan } from '../pay-lines';
import { halfYearStart, monthInWords, monthsLater, monthText } from '../pay-months';
import type { PartFacts } from './pay-parts';

/** What a company has entered for the new payroll. No database here. */
export type SetupFacts = {
  rules: RuleLine[];
  law: LawRow[];
  payroll: HrPayroll | null;
  /** `homeShops` as loadRoster gives them; `apprentice` in the job of today. */
  people: (Named & Employment & Pick<RosterPerson, 'homeShops'> & { apprentice: boolean })[];
  shops: (Named & { state: string | null; localBodyId: string | null })[];
  places: (Named & { rates: { validFrom: Date }[] })[];
};
/**
 * `undecided`: people about whose PF or ESI of the month nobody has decided yet. `withoutTotals`: those who need opening totals and have
 * none. `withoutAccount`: what has no account in the books; left out: nobody has asked. All by name.
 */
export type MonthFacts = SetupFacts & { undecided: Named[]; withoutTotals: Named[]; withoutAccount?: string[] };
/** With the runs and the pay lines that are there already. */
export type StartFacts = MonthFacts & {
  runs: { month: Date; status: PayrollRunStatus }[];
  lines: (PayLineSpan & { payType: PayType; person: Named & Pick<Employment, 'exitDate'>; part: Named & PartFacts })[];
};

export const MISSING_CODES = ['DAYS_FROM', 'PF_ESI', 'DEFAULT_SHOP', 'OTHER_STATE', 'SHOP_PLACE', 'PLACE_OPEN', 'COVERS_OPEN', 'OPENING_TOTALS', 'BOOK_ACCOUNTS'] as const;
export type MissingCode = (typeof MISSING_CODES)[number];
export type StartCode = 'RUN_EXISTS' | 'DRAFT_EXISTS' | 'PART_NOT_SET' | 'OLD_DEDUCTIONS' | 'HOURLY_DEDUCTION' | 'SETUP_OPEN';
/** `link`: the page where it is put right; null when that is Pay setup itself. */
export type OpenPoint<Code> = { code: Code; text: string; link: string | null };

/** The shops whose state and place must be known, and the people who have no shop when they first work from `firstDay` on. */
export function shopsInUse({ payroll, people, shops }: SetupFacts, firstDay: Date) {
  const inUse = new Set<string | null | undefined>();
  const withoutShop: Named[] = [];
  for (const person of people) {
    const works = workingPeriod(person, firstDay, null);
    if (!works) continue;
    if (!shopOn(person, works.first)) withoutShop.push(person);
    const moves = person.homeShops.flatMap(({ validFrom }) => (validFrom && validFrom > works.first ? [validFrom] : []));
    // The place of the shop on the first day of the half-year gets the professional tax.
    for (const day of [halfYearStart(firstDay), works.first, ...moves]) {
      if (workingPeriod(person, day, day)) inUse.add(shopOn(person, day) ?? payroll?.defaultShopId);
    }
  }
  return { inUse: shops.filter(({ id }) => inUse.has(id)).sort(byName), withoutShop: withoutShop.sort(byName) };
}

/** What HR still has to enter before the new payroll can work out the month that begins on `firstDay`. */
export function missingFor(facts: MonthFacts, firstDay: Date): OpenPoint<MissingCode>[] {
  const { rules, payroll, undecided, withoutTotals, withoutAccount = [] } = facts;
  const { inUse, withoutShop } = shopsInUse(facts, firstDay);
  const outside = inUse.filter(({ state }) => state && state !== TAMIL_NADU);
  const inside = inUse.filter((shop) => !outside.includes(shop));
  const withoutPlace = inside.filter(({ localBodyId }) => !localBodyId);
  const taxDay = halfYearStart(firstDay);
  const unconfirmed = facts.places.filter(({ id, rates }) => inside.some(({ localBodyId }) => localBodyId === id) && !versionOn(rates, taxDay)).sort(byName);

  const texts: Record<MissingCode, string | false> = {
    DAYS_FROM: !versionOn(rules.filter(({ key }) => key === 'DAYS_FROM'), firstDay) && 'Nobody has chosen yet where the days of a month come from.',
    PF_ESI: (!payroll || payroll.pfRegistered === null || payroll.esiRegistered === null) && 'Say whether the company is registered for PF and for ESI.',
    DEFAULT_SHOP: !payroll?.defaultShopId && `${withoutShop.length ? `${who(withoutShop, 'has', 'have')} no shop. ` : ''}Choose a default shop.`,
    OTHER_STATE: outside.length > 0 && `${who(outside, 'is', 'are')} outside Tamil Nadu. The new payroll knows only the rules of Tamil Nadu.`,
    SHOP_PLACE: withoutPlace.length > 0 && `${who(withoutPlace, 'has', 'have')} no town or village yet.`,
    PLACE_OPEN: unconfirmed.length > 0 && `Nobody has confirmed the amounts of ${names(unconfirmed)} for the half-year from ${inWords(taxDay)}.`,
    COVERS_OPEN: undecided.length > 0 && `Nobody has decided yet about PF or ESI of ${names(undecided)}.`,
    OPENING_TOTALS: withoutTotals.length > 0 && `${who(withoutTotals, 'has', 'have')} no opening totals up to ${inWords(dayBefore(firstDay))}.`,
    BOOK_ACCOUNTS: withoutAccount.length > 0 && `${who(withoutAccount.map((name) => ({ id: name, name })), 'has', 'have')} no account in the books yet.`,
  };
  const month = monthText(firstDay);
  const links: Partial<Record<MissingCode, string>> = { COVERS_OPEN: `/hr/payroll/covers?month=${month}&show=open`, OPENING_TOTALS: `/hr/payroll/opening?month=${month}&show=missing` };
  return (Object.keys(texts) as MissingCode[]).flatMap((code) => (texts[code] ? [{ code, text: texts[code], link: links[code] ?? null }] : []));
}

/** HR hears of it so many people before a company has to register. */
const PEOPLE_BEFORE = 2;

/** For a company that has said that it is not registered. */
export function registrationWarnings({ law, payroll, people }: SetupFacts, today: Date): string[] {
  const working = people.filter((person) => workingPeriod(person, today, today));
  const warning = (what: 'PF' | 'ESI', { length }: typeof people) => {
    const limit = lawOn(law, `${what}_PEOPLE`, TAMIL_NADU, today)?.people;
    return limit && length >= limit - PEOPLE_BEFORE ? [`${length} people work here. From ${limit} on the company has to register for ${what}, and it stays registered with fewer.`] : [];
  };
  return [
    ...(payroll?.pfRegistered === false ? warning('PF', working.filter(({ apprentice }) => !apprentice)) : []),
    ...(payroll?.esiRegistered === false ? warning('ESI', working) : []),
  ];
}

/** Runs of the months that the new payroll would make. */
function runProblems(runs: StartFacts['runs'], firstDay: Date): OpenPoint<StartCode>[] {
  const problems: OpenPoint<StartCode>[] = [];
  const page = (month: Date) => `/hr/payroll/runs/${monthText(month)}`;
  const later = runs.filter(({ month }) => month >= firstDay).sort((a, b) => a.month.getTime() - b.month.getTime());
  const last = later.filter(({ status }) => status !== 'DRAFT').at(-1)?.month;
  if (last) problems.push({ code: 'RUN_EXISTS', text: `The last run is for ${monthInWords(last)}. Start with ${monthInWords(monthsLater(last, 1))} or a later month.`, link: page(last) });
  for (const { month } of later.filter(({ status }) => status === 'DRAFT')) {
    problems.push({ code: 'DRAFT_EXISTS', text: `There is a draft for ${monthInWords(month)}. The start deletes it, with everything typed into it.`, link: page(month) });
  }
  return problems;
}

export const distinct = <T extends Named>(all: T[]): T[] => [...new Map(all.map((one) => [one.id, one])).values()].sort(byName);

/** Whether somebody still gets a line on the first day or later. */
export const isInUse = (line: PayLineSpan, { exitDate }: Pick<Employment, 'exitDate'>, firstDay: Date): boolean =>
  paidDays(line, { from: firstDay, to: null }) !== null && !(exitDate && exitDate < firstDay);

/** Pay in use that the new payroll cannot take as it is. */
function lineProblems(lines: StartFacts['lines'], firstDay: Date): OpenPoint<StartCode>[] {
  const problems: OpenPoint<StartCode>[] = [];
  const inUse = lines.filter((line) => isInUse(line, line.person, firstDay));
  // Also of somebody who has left: the line counts again when the last day is taken back.
  const withoutKind = distinct(lines.filter((line) => !line.part.kind && paidDays(line, { from: firstDay, to: null })).map(({ part }) => part));
  if (withoutKind.length) problems.push({ code: 'PART_NOT_SET', text: `${who(withoutKind, 'has', 'have')} no kind yet.`, link: '/hr/payroll/components' });

  const withOldPart = distinct(inUse.filter(({ part }) => part.kind === 'OLD_STATUTORY').map(({ person }) => person));
  if (withOldPart.length) {
    const people = counted(withOldPart.length, 'person still has', 'people still have');
    problems.push({ code: 'OLD_DEDUCTIONS', text: `${people} a typed PF, ESI, tax or advance deduction from ${inWords(firstDay)} on. It would be taken twice.`, link: null });
  }

  const hourly = inUse
    .filter(({ part, payType }) => payType === 'HOURLY' && part.type === 'DEDUCTION' && part.kind && part.kind !== 'OLD_STATUTORY')
    .map((line) => ({ id: `${line.person.id} ${line.part.id}`, name: line.person.name, part: line.part, person: line.person, from: paidDays(line, { from: firstDay, to: null })!.from }))
    // `distinct` keeps the last one: the earliest line.
    .sort((a, b) => b.from.getTime() - a.from.getTime());
  for (const { part, person, from } of distinct(hourly)) {
    problems.push({ code: 'HOURLY_DEDUCTION', text: `${part.name} of ${person.name} is still per hour in ${monthInWords(from)}. Set it per month from ${inWords(from)} on.`, link: `/hr/payroll/structures?employee=${person.id}` });
  }
  return problems;
}

/** What stops the start of the new payroll with the month that begins on `firstDay`. */
export const startProblems = (facts: StartFacts, firstDay: Date): OpenPoint<StartCode>[] => [
  ...runProblems(facts.runs, firstDay),
  ...lineProblems(facts.lines, firstDay),
  ...missingFor(facts, firstDay).map(({ text, link }) => ({ code: 'SETUP_OPEN' as const, text, link })),
];
