import { GstSupplyType } from '@prisma/client';

export const TAX_KINDS = ['SALES', 'PURCHASE'] as const;
export type TaxKind = (typeof TAX_KINDS)[number];
export const RULE_SUPPLY = ['ANY', 'INTRA_STATE', 'INTER_STATE'] as const;
export const RULE_PARTY = ['ANY', 'REGISTERED', 'UNREGISTERED'] as const;

export type MatchableRule = {
  priority: number;
  supply: string;
  partyRegistered: string;
  gstRegistrationId: string | null;
  partyStateCode: string | null;
  isActive: boolean;
  createdAt: Date;
};

export type RuleContext = { supply: GstSupplyType; partyRegistered: boolean; registrationId: string | null; partyStateCode: string | null };

/** In-state when either side's state is unknown (as documents are taxed today), out-of-state when the two differ. */
export function supplyBetween(ownStateCode: string | null, partyStateCode: string | null): GstSupplyType {
  if (!ownStateCode || !partyStateCode) return GstSupplyType.INTRA_STATE;
  return ownStateCode === partyStateCode ? GstSupplyType.INTRA_STATE : GstSupplyType.INTER_STATE;
}

export function ruleMatches(rule: MatchableRule, ctx: RuleContext): boolean {
  if (!rule.isActive) return false;
  if (rule.supply !== 'ANY' && rule.supply !== ctx.supply) return false;
  if (rule.partyRegistered === 'REGISTERED' && !ctx.partyRegistered) return false;
  if (rule.partyRegistered === 'UNREGISTERED' && ctx.partyRegistered) return false;
  if (rule.gstRegistrationId && rule.gstRegistrationId !== ctx.registrationId) return false;
  if (rule.partyStateCode && rule.partyStateCode !== ctx.partyStateCode) return false;
  return true;
}

/** The rule that applies: the lowest priority among those that match (the older one on a tie). */
export function pickRule<T extends MatchableRule>(rules: T[], ctx: RuleContext): T | null {
  const matching = rules.filter((r) => ruleMatches(r, ctx));
  matching.sort((a, b) => a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime());
  return matching[0] ?? null;
}

/** The HSN master entry for a code: an exact match, else the longest entry the code starts with (at least four digits). */
export function matchHsn<T extends { code: string }>(entries: T[], code: string | null | undefined): T | null {
  const wanted = code?.trim() ?? '';
  if (!wanted) return null;
  const exact = entries.find((e) => e.code === wanted);
  if (exact) return exact;
  return entries.filter((e) => e.code.length >= 4 && wanted.startsWith(e.code)).sort((a, b) => b.code.length - a.code.length)[0] ?? null;
}
