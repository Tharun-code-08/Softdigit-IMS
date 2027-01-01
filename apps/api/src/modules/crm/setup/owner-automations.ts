import { isDeepStrictEqual } from 'node:util';
import { allSteps, type Automation } from '../automations/automation.schema';

/** One that calls another system. SoftDigit makes those, because they send what a lead says out of the program. */
export const callsOut = (one: Automation): boolean => allSteps(one.steps).some((step) => step.kind === 'do' && step.action === 'webhook');
/** What the owner may change of one that calls out: what it is called, and whether it is on. */
const fixed = ({ name: _name, active: _active, activeSince: _activeSince, ...rest }: Automation) => rest;

/** Why the owner cannot have these automations, or null. */
export function ownersProblem(live: Automation[], next: Automation[]): string | null {
  const before = new Map(live.filter(callsOut).map((one) => [one.key, one]));
  for (const one of next) {
    const was = before.get(one.key);
    if (was ? !isDeepStrictEqual(fixed(was), fixed(one)) : callsOut(one)) return `"${one.name}" calls another system. Ask SoftDigit to change it; you can switch it on or off`;
  }
  const gone = [...before.values()].find((one) => !next.some((other) => other.key === one.key));
  return gone ? `"${gone.name}" calls another system. Switch it off instead of removing it` : null;
}

/** The owner's automations of an earlier version, with those of SoftDigit as they are now. */
export const withoutCallsOut = (old: Automation[], live: Automation[]): Automation[] => {
  const theirs = live.filter(callsOut);
  return [...old.filter((one) => !callsOut(one) && !theirs.some((other) => other.key === one.key)), ...theirs];
};
