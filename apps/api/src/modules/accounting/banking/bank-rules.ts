import { Prisma } from '@prisma/client';

export type RuleSide = 'ANY' | 'IN' | 'OUT';

/** What a rule looks at. */
export type BankRuleConditions = {
  bankAccountId: string | null;
  side: RuleSide;
  matchText: string;
  amountMin: Prisma.Decimal | null;
  amountMax: Prisma.Decimal | null;
};

export type RankedRule = BankRuleConditions & { id: string; priority: number; isActive: boolean; createdAt: Date };

/** A statement line as the rules see it. */
export type RuleLine = { bankAccountId: string; side: 'IN' | 'OUT'; amount: Prisma.Decimal; description: string; reference: string | null };

const normalize = (s: string) => s.toUpperCase().replace(/\s+/g, ' ').trim();

/** The words or phrases a rule looks for (comma-separated), any of which will do. */
export const ruleTerms = (matchText: string | null | undefined): string[] => [
  ...new Set(
    (matchText ?? '')
      .split(',')
      .map(normalize)
      .filter((t) => t.length > 0),
  ),
];

/**
 * Whether a rule fits a line: its bank account (or every account), its side, its amount range, and one of its words
 * or phrases in the line's narration or reference (case and spacing aside). A rule without words fits nothing.
 */
export function ruleFits(rule: BankRuleConditions, line: RuleLine): boolean {
  if (rule.bankAccountId && rule.bankAccountId !== line.bankAccountId) return false;
  if (rule.side !== 'ANY' && rule.side !== line.side) return false;
  if (rule.amountMin && line.amount.lt(rule.amountMin)) return false;
  if (rule.amountMax && line.amount.gt(rule.amountMax)) return false;
  const terms = ruleTerms(rule.matchText);
  if (!terms.length) return false;
  const text = normalize(`${line.description} ${line.reference ?? ''}`);
  return terms.some((t) => text.includes(t));
}

/** The rule that handles a line: the first active one that fits, by priority (lower first), then the oldest. */
export function pickRule<T extends RankedRule>(rules: T[], line: RuleLine): T | null {
  return (
    [...rules]
      .filter((r) => r.isActive)
      .sort((a, b) => a.priority - b.priority || a.createdAt.getTime() - b.createdAt.getTime())
      .find((r) => ruleFits(r, line)) ?? null
  );
}
