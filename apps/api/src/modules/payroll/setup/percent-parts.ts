import { ConflictException } from '@nestjs/common';
import type { SalaryComponent } from '@prisma/client';
import type { Named } from '../../hr-setup-list/setup-facts';
import { who } from '../../hr-setup-list/setup-lines';
import { refused } from '../../hr-setup/refusals';

/**
 * Before a part becomes a percentage of another one, or of a different one, or an amount again. Also before a percentage is
 * switched on again, because its other part has to be in use: then with `percentLines` 0 and `asBase` empty, as nothing else
 * changes. Not before any other change: a part that somebody has a percentage of is refused here. No database here.
 *
 * `part`: as it will be, without an id while it is new. `base`: the part that the percentage is of. `percentLines`: how many
 * percentages of this part were typed for people and not corrected. `asBase`: the parts that are a percentage of this one, also
 * those that are switched off: people are paid them until their last day, and they can be switched on again.
 */
export function assertPercentage(
  part: Pick<SalaryComponent, 'type' | 'kind' | 'calc'> & { id: string | null },
  base: Pick<SalaryComponent, 'id' | 'type' | 'calc' | 'isActive'> | null,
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
  if (!base?.isActive || base.type !== 'EARNING' || base.calc !== 'FIXED' || base.id === part.id) throw refused('percentOfId', 'Choose another earning that is an amount.');
}

/** Without this part the others are not paid, and a percentage of a percentage is not possible. */
const percentOfIt = (parts: Named[]) => new ConflictException({
  message: `${who(parts, 'is', 'are')} a percentage of this part. Change or switch ${parts.length === 1 ? 'that one' : 'them'} off first.`,
  code: 'PERCENT_OF_IT',
  details: { parts },
});
