import { describeError } from '@/lib/errors';

/** The company does not have this part of HR, or the server does not know its address yet. A closed door is neither. */
export function isSwitchedOff(error: unknown): boolean {
  const { code, status } = describeError(error);
  return code === 'NOT_SWITCHED_ON' || status === 404;
}
