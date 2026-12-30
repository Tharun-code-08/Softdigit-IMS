import type { HrFaceStepKind } from '@prisma/client';
import { ruleOn, type RuleLine, type RuleValues } from '../hr-settings/company-rules';
import { newestFirst, versionOn } from '../hr-setup/shift-times';

/** What the face check asks of a person, and what it makes of a check-in. No database here. */

/**
 * ASK: no picture is registered yet. REFUSED: they do not want it, and HR marks the days. WAITS_FOR_HR: registered and in use, but
 * HR has not seen yet that it is this person. AGAIN: HR asked for a new picture.
 */
export const FACE_STATES = ['ASK', 'REFUSED', 'WAITS_FOR_HR', 'REGISTERED', 'AGAIN'] as const;
export type FaceState = (typeof FACE_STATES)[number];

type Step = { kind: HrFaceStepKind };

/** The last answer of the person. What HR asked since does not change it. `steps`: the newest first. */
export const lastAnswer = <T extends Step>(steps: readonly T[]): T | undefined => steps.find(({ kind }) => kind !== 'AGAIN');

/** A session that was opened before the last no, or before HR asked for a new picture, is over: this is the id of that step. */
export const voidedBy = (steps: readonly (Step & { id: string })[]): string | null => steps.find(({ kind }) => kind !== 'AGREED')?.id ?? null;

/** Whether HR marks the days because of the refusal, today or from a later day on. Not when it set no way, or HR has set another one since: then the person is asked again. */
export function refusalStands<T extends { id: string; validFrom: Date }>(lines: readonly T[], { ruleId }: { ruleId: string | null }, today: Date): boolean {
  const rule = lines.find(({ id }) => id === ruleId);
  return rule !== undefined && (rule.validFrom > today || versionOn(lines, today) === rule);
}

/**
 * Whether somebody had a registered picture when they tapped, and lost it only since then, because HR asked for a new one: the
 * check-in was on its way, such as without internet. `registered`: when each of their pictures was registered.
 */
export function hadPictureAtTap(steps: readonly (Step & { at: Date })[], registered: readonly Date[], tap: Date): boolean {
  const asked = steps.find(({ kind }) => kind === 'AGAIN');
  if (!asked || asked.at <= tap) return false;
  const since = Math.max(...registered.filter((at) => at <= tap).map((at) => at.getTime()));
  return since > -Infinity && !steps.some(({ kind, at }) => kind !== 'AGREED' && at.getTime() >= since && at <= tap);
}

export function faceState(steps: readonly Step[], face: { confirmedAt: Date | null } | null): FaceState {
  if (lastAnswer(steps)?.kind === 'REFUSED') return 'REFUSED';
  if (face) return face.confirmedAt ? 'REGISTERED' : 'WAITS_FOR_HR';
  const refused = steps.findIndex(({ kind }) => kind === 'REFUSED');
  return (refused < 0 ? steps : steps.slice(0, refused)).some(({ kind }) => kind === 'AGAIN') ? 'AGAIN' : 'ASK';
}

/** Since when the photos are compared, or from which later day on. Null: neither. */
export function faceCheckFrom(rules: readonly RuleLine[], today: Date): Date | null {
  const lines = newestFirst(rules.filter(({ key }) => key === 'FACE_CHECK'));
  const isOn = ({ value }: RuleLine) => value !== 'OFF';
  if (ruleOn(rules, 'FACE_CHECK', today) === 'OFF') return lines.filter((line) => line.validFrom > today && isOn(line)).at(-1)?.validFrom ?? null;
  const held = lines.filter(({ validFrom }) => validFrom <= today);
  const offSince = held.findIndex((line) => !isOn(line));
  return (offSince < 0 ? held : held.slice(0, offSince)).at(-1)!.validFrom;
}

export type Compared = 'SAME' | 'DIFFERENT' | 'NO_FACE';
export type CheckResult = Compared | 'NOT_CHECKED';

/** What a check-in gets once its photo was compared. Null: nothing. */
export function judgeFace(result: CheckResult, rule: RuleValues['FACE_CHECK']): { mark: 'FACE_DIFFERENT' | 'FACE_NOT_CHECKED'; refused: boolean } | null {
  if (result === 'SAME') return null;
  if (result === 'NOT_CHECKED') return { mark: 'FACE_NOT_CHECKED', refused: false };
  return { mark: 'FACE_DIFFERENT', refused: rule === 'HOLD' };
}

export type Levels = { live: number; alike: number };
const START: Levels = { live: 80, alike: 90 };

/** From how many percent on Amazon's answer counts, for a real person and for the same person. */
export function levelsOf(read: (name: string) => string | undefined): Levels {
  const level = (name: string, start: number) => {
    const value = Number(read(name)?.trim() || start);
    return value >= 1 && value <= 100 ? value : start;
  };
  return { live: level('HR_FACE_LIVE_LEVEL', START.live), alike: level('HR_FACE_ALIKE_LEVEL', START.alike) };
}
