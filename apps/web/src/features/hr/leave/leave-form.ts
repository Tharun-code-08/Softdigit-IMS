import type { EmploymentType } from '@/hooks/use-employee-job';
import type { LeaveKind, LeaveRules } from '@/hooks/use-leave';
import { hasBalance, isByLaw, numberOf } from './leave-text';

/** The rules of a type as they stand in the window: numbers as they are typed, and a tick for each list or number that can be left open. */
export type RulesForm = Pick<LeaveRules, 'credit' | 'afterMonths' | 'joining' | 'halfDays' | 'onlyHr'> & {
  days: string;
  noLimit: boolean;
  carryOver: string;
  onlySome: boolean;
  forWhom: EmploymentType[];
};
export const NEW_RULES: RulesForm = { credit: 'YEARLY', days: '', afterMonths: 0, joining: 'ALL', noLimit: false, carryOver: '0', halfDays: true, onlySome: false, forWhom: [], onlyHr: false };

export const formOf = ({ credit, days, afterMonths, joining, carryOver, halfDays, forWhom, onlyHr }: LeaveRules): RulesForm => ({
  credit, afterMonths, joining, halfDays, forWhom, onlyHr, days: days ? String(days) : '', noLimit: carryOver === null, carryOver: String(carryOver ?? 0), onlySome: forWhom.length > 0,
});

type OpenField = 'credit' | 'days' | 'afterMonths' | 'joining' | 'carryOver' | 'forWhom' | 'onlyHr';
/** What a kind of leave leaves open. The window asks only for this, and `rulesOf` sends for the rest what the kind fixes. */
export function openFields(kind: LeaveKind, { credit }: Pick<RulesForm, 'credit'>): OpenField[] {
  const isFixed = kind === 'DAY_OFF_OWED' || !hasBalance(kind);
  const isGiven = !isFixed && credit !== 'NONE';
  const isOpen: Record<OpenField, boolean> = {
    credit: !isFixed,
    days: isGiven,
    // By law sick and casual leave come from the first day on, and by the month nobody can wait for earned leave.
    afterMonths: isGiven && (kind === 'OTHER' || (kind === 'EARNED' && credit === 'YEARLY')),
    joining: isGiven && credit === 'YEARLY',
    carryOver: !isFixed,
    forWhom: !isByLaw(kind),
    onlyHr: kind !== 'MATERNITY',
  };
  return (Object.keys(isOpen) as OpenField[]).filter((field) => isOpen[field]);
}

/** The fields that can show a refusal. One about anything else stands in the window itself. */
export const errorFields = (kind: LeaveKind, form: Pick<RulesForm, 'credit'>) => ['validFrom', ...openFields(kind, form).filter((field) => field !== 'joining' && field !== 'onlyHr')];

/** What is sent, and what is wrong with what was typed. What the law asks for is left to the server. */
export function rulesOf(kind: LeaveKind, form: RulesForm): { rules: LeaveRules; wrong: Record<string, string> } {
  const open = openFields(kind, form);
  const asks = (field: OpenField) => open.includes(field);
  const days = numberOf(form.days);
  const most = numberOf(form.carryOver);
  const [isSome, hasLimit] = [asks('forWhom') && form.onlySome, asks('carryOver') && !form.noLimit];
  const wrong = {
    ...(asks('days') && !(days && days <= 365 && Number.isInteger(days * 2)) && { days: 'Type how many days a year, such as 12 or 0.5.' }),
    ...(hasLimit && !(most !== null && most <= 365 && Number.isInteger(most)) && { carryOver: 'Type whole days, 0 to 365, or no limit.' }),
    // An empty list would mean everybody.
    ...(isSome && !form.forWhom.length && { forWhom: 'Choose at least one.' }),
  };
  const rules: LeaveRules = {
    credit: asks('credit') ? form.credit : 'NONE',
    days: asks('days') ? days ?? 0 : 0,
    afterMonths: asks('afterMonths') ? form.afterMonths : 0,
    joining: form.joining,
    // A day off that is owed does not lapse.
    carryOver: hasLimit ? most : asks('carryOver') || kind === 'DAY_OFF_OWED' ? null : 0,
    halfDays: form.halfDays,
    forWhom: isSome ? form.forWhom : [],
    onlyHr: !asks('onlyHr') || form.onlyHr,
  };
  return { rules, wrong };
}
