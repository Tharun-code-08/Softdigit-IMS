import type { CrmTemperature } from '@prisma/client';
import type { CrmSetup } from '../setup/crm-setup.schema';

export function temperatureOf(points: number, { hotFrom, warmFrom }: Pick<CrmSetup['scoring'], 'hotFrom' | 'warmFrom'>): CrmTemperature {
  if (points >= hotFrom) return 'HOT';
  return points >= warmFrom ? 'WARM' : 'COLD';
}

/** A lead's points: what the AI counted, if it has judged, and what automations added or took off. */
export const totalPoints = (judged: number | null, added: number): number => Math.min(1000, Math.max(0, (judged ?? 0) + added));
