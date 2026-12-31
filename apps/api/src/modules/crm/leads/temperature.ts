import type { CrmTemperature } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';

export function temperatureOf(points: number, { hotFrom, warmFrom }: Pick<CrmSetup['scoring'], 'hotFrom' | 'warmFrom'>): CrmTemperature {
  if (points >= hotFrom) return 'HOT';
  return points >= warmFrom ? 'WARM' : 'COLD';
}

/** A lead's points: what the AI counted, if it has judged, and what automations added or took off. */
export const totalPoints = (judged: number | null, added: number): number => Math.min(1000, Math.max(0, (judged ?? 0) + added));

/** Points and band of a lead. Not judged and below Warm, it has no band: nothing was found against it, so it is not Cold. */
export function scoreOf(judged: number | null, added: number, scoring: Pick<CrmSetup['scoring'], 'hotFrom' | 'warmFrom'>): { points: number | null; temperature: CrmTemperature | null } {
  if (judged === null && added === 0) return { points: null, temperature: null };
  const points = totalPoints(judged, added);
  return { points, temperature: judged === null && points < scoring.warmFrom ? null : temperatureOf(points, scoring) };
}
