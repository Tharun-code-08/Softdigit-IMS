import { HIDE_FROM } from './crm-hidden';

/** The cards of the lead page's side column, as in the API's schema, in the usual order. */
export const PAGE_CARDS = [
  { card: 'score', label: 'AI score' },
  { card: 'need', label: 'What they need' },
  { card: 'qualify', label: 'Qualification' },
  { card: 'person', label: 'The person' },
  { card: 'form', label: 'Their form' },
  { card: 'deals', label: 'Deals' },
  { card: 'quotations', label: 'Quotations' },
  { card: 'automations', label: 'Automations' },
  { card: 'comments', label: 'Comments and files' },
  { card: 'others', label: 'Other leads of this person' },
] as const;
export type PageCard = (typeof PAGE_CARDS)[number]['card'];

export const LAYOUT_ROLES = [{ role: 'OWNER', label: 'Owner' }, { role: 'ADMIN', label: 'Admin' }, ...HIDE_FROM] as const;
export type LayoutRole = (typeof LAYOUT_ROLES)[number]['role'];
