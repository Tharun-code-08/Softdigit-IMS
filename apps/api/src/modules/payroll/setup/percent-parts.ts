import { ConflictException } from '@nestjs/common';
import type { EmployeeSalaryStructureLine, PayLineUnit, Prisma, SalaryComponent } from '@prisma/client';
import type { Named } from '../../hr-setup-list/setup-facts';
import { who } from '../../hr-setup-list/setup-lines';
import { inWords, refused } from '../../hr-setup/refusals';
import { monthInWords } from '../pay-months';

/** Percentages that somebody typed and nobody took out, for a query. One that does not count now can come back, so it is here too. */
export const PERCENTAGES = { unit: 'PERCENT', voidedAt: null } satisfies Prisma.EmployeeSalaryStructureLineWhereInput;

type PercentPart = Pick<SalaryComponent, 'calc' | 'percentOfId'>;

/** How a part is typed after a change. The other part counts only with a percentage. */
export function percentSettings(part: PercentPart, sent: { calc?: SalaryComponent['calc']; percentOfId?: string }): PercentPart {
  const calc = sent.calc ?? part.calc;
  return { calc, percentOfId: calc === 'PERCENT' ? (sent.percentOfId ?? part.percentOfId) : null };
}

/**
 * Before a part becomes a percentage of another one, or of a different one, or an amount again. Also before a percentage is
 * switched on again, because its other part has to be in use: then with `percentLines` 0 and `asBase` empty, as nothing else
 * changes. Not before any other change: a part that somebody has a percentage of is refused here. No database here.
 *
 * `part`: as it will be, without an id while it is new. `base`: the part that the percentage is of. `percentLines`: how many
 * percentages of this part were typed for people and not taken out. `asBase`: the parts that are a percentage of this one, also
 * those that are switched off: people are paid them until their last day, and they can be switched on again.
 */
export function assertPercentage(
  part: Pick<SalaryComponent, 'type' | 'kind' | 'calc'> & { id: string | null },
  base: Pick<SalaryComponent, 'id' | 'name' | 'type' | 'calc' | 'isActive'> | null,
  { percentLines, asBase }: { percentLines: number; asBase: Named[] },
): void {
  if (percentLines) {
    throw new ConflictException({ message: 'Somebody has a percentage of this part already, so it stays as it is. Add a new part, and end this one.', code: 'PART_HAS_LINES' });
  }
  if (part.calc === 'FIXED') return;
  if (part.type === 'DEDUCTION') throw refused('calc', 'A deduction is always an amount.');
  if (!part.kind) throw refused('calc', 'Say what this part is before you make it a percentage.');
  if (asBase.length) throw percentOfIt(asBase);
  // No chains: the other part is always an amount.
  if (base?.type !== 'EARNING' || base.calc !== 'FIXED' || base.id === part.id) throw refused('percentOfId', 'Choose another earning that is an amount.');
  if (!base.isActive) throw refused('percentOfId', `${base.name} is switched off. Switch it on first.`);
}

/** Without this part the others are not paid, and a percentage of a percentage is not possible. */
export const percentOfIt = (parts: Named[]) => new ConflictException({
  message: `${who(parts, 'is', 'are')} a percentage of this part. Change or switch ${parts.length === 1 ? 'that one' : 'them'} off first.`,
  code: 'PERCENT_OF_IT',
  details: { parts },
});

const TYPE_PERCENTAGE = 'Type a percentage from 0.01 to 1,000.';

/**
 * Before pay is typed for a person. A percentage counts only in the new payroll. An amount of the same part goes on until the
 * first percentage, and none is typed after one: it would take the place of the percentage and go on in rupees.
 *
 * `base`: the part that this one is a percentage of. `percentage`: the first one of this part that was typed for the person.
 * `isOn`: the new payroll is switched on. Without it a percentage is refused before this.
 */
export function assertUnit(
  { name, calc }: Pick<SalaryComponent, 'name' | 'calc'>,
  base: Pick<SalaryComponent, 'name'> | null,
  { unit, amount, effectiveFrom }: { unit: PayLineUnit; amount: number; effectiveFrom: Date },
  { firstMonth, percentage, isOn }: { firstMonth: Date | null; percentage: Pick<EmployeeSalaryStructureLine, 'amount' | 'effectiveFrom'> | null; isOn: boolean },
): void {
  if (calc !== 'PERCENT' || !base) {
    if (unit === 'PERCENT') throw refused('amount', `${name} is an amount, not a percentage.`);
    return;
  }
  if (unit === 'PERCENT') {
    if (!firstMonth) throw new ConflictException({ message: 'A percentage counts only in the new payroll. The Owner starts it on Pay setup first.', code: 'PERCENT_FROM_START' });
    if (effectiveFrom < firstMonth) throw refused('effectiveFrom', `Choose ${inWords(firstMonth)} or a later day. A percentage does not count before.`);
    if (amount <= 0 || amount > 1000) throw refused('amount', TYPE_PERCENTAGE);
    return;
  }
  if (firstMonth && effectiveFrom >= firstMonth) {
    const from = `${name} is a percentage of ${base.name} from ${monthInWords(firstMonth)} on`;
    throw isOn
      ? refused('amount', `${from}. ${TYPE_PERCENTAGE}`)
      : new ConflictException({ message: `${from}, and the new payroll is switched off at the moment.`, code: 'PAYROLL_PAUSED' });
  }
  if (percentage) {
    throw new ConflictException({
      message: `${name} is ${percentage.amount.toString()}% of ${base.name} from ${inWords(percentage.effectiveFrom)} on. Take that line out first.`,
      code: 'PERCENT_FOLLOWS',
    });
  }
}
