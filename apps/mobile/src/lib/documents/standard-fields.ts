import { standardLabel, type CompanyRules } from '@/lib/company-fields';

/** What a company has decided about a standard field of a document: whether its form shows it, and whether it has to be filled. */
type Rules = Pick<CompanyRules, 'mandatory' | 'hidden'>;

export const isShown = ({ hidden }: Rules, field: string): boolean => !hidden.has(field);
export const isAsked = (rules: Rules, field: string): boolean => rules.mandatory.has(field) && isShown(rules, field);
/** "Due date", and "Due date *" where it has to be filled. */
export const fieldLabel = (rules: Rules, field: string): string => `${standardLabel(field)}${isAsked(rules, field) ? ' *' : ''}`;
