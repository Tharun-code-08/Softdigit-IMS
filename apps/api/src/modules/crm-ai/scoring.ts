import type { CrmTemperature } from '@prisma/client';
import { isValidGstin } from '../../common/utils/gstin';
import { AI_SIGNALS, type AiSignal, type CrmSetup } from '../crm/setup/crm-setup.schema';

export type Signals = Record<AiSignal, boolean>;
export type Doubts = { mistake: boolean; junk: boolean; detailsDoNotFit: boolean };
export const CRM_MARKS = ['COMPANY', 'MISTAKE', 'JUNK'] as const;
export type CrmMark = (typeof CRM_MARKS)[number];

/** The model only says what it saw. What that is worth is the shop's own numbers, added up here. */
export function pointsOf(signals: Signals, weights: CrmSetup['scoring']['points']): number {
  const sum = (Object.keys(AI_SIGNALS) as AiSignal[]).reduce((total, signal) => total + (signals[signal] ? weights[signal] : 0), 0);
  return Math.max(0, sum);
}

export function temperatureOf(points: number, { hotFrom, warmFrom }: Pick<CrmSetup['scoring'], 'hotFrom' | 'warmFrom'>): CrmTemperature {
  if (points >= hotFrom) return 'HOT';
  return points >= warmFrom ? 'WARM' : 'COLD';
}

/** What a person should look at before time goes into the lead. A mark never changes its status. */
export function marksOf(doubts: Doubts, gstin: string | null, on: CrmSetup['ai']['marks']): CrmMark[] {
  const marks: CrmMark[] = [];
  if (on.company && (doubts.detailsDoNotFit || (gstin && !isValidGstin(gstin)))) marks.push('COMPANY');
  if (on.mistake && doubts.mistake) marks.push('MISTAKE');
  if (on.junk && doubts.junk) marks.push('JUNK');
  return marks;
}
