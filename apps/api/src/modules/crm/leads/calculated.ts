import { Prisma } from '@prisma/client';
import { evaluate, formulaRefs, parseFormula } from '../../../common/utils/formula';
import type { CrmSetup } from '../setup/crm-setup.schema';

type Lead = { budget: unknown; answers: unknown };

const amount = (value: unknown): Prisma.Decimal | null => {
  if (value === null || value === undefined || value === '' || typeof value === 'boolean') return null;
  const text = String(value);
  return Number.isFinite(Number(text)) ? new Prisma.Decimal(text) : null;
};

/** The fields a formula reads, by their keys. A formula that cannot be read uses nothing. */
export function inputsOf(formula: string | undefined): string[] {
  try {
    return [...formulaRefs(parseFormula(formula ?? ''))].map((code) => code.toLowerCase());
  } catch {
    return [];
  }
}

/**
 * The calculated fields of one lead, worked out when it is read, so they are never out of date. One that lacks a
 * number it needs, or that is hidden from the reader, is left out.
 */
export function calculated(setup: Pick<CrmSetup, 'fields'>, lead: Lead, hidden: ReadonlySet<string>): Record<string, number> {
  const answers = (lead.answers ?? {}) as Record<string, unknown>;
  const out: Record<string, number> = {};
  for (const field of setup.fields) {
    if (field.type !== 'calculated' || !field.active || hidden.has(field.key)) continue;
    let value: Prisma.Decimal | null = null;
    try {
      value = evaluate(parseFormula(field.formula ?? ''), (code) => amount(code === 'BUDGET' ? lead.budget : answers[code.toLowerCase()]));
    } catch {
      continue;
    }
    if (value !== null) out[field.key] = value.toDecimalPlaces(2).toNumber();
  }
  return out;
}
