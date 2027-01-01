import { describeError } from '@/lib/errors';

/** The company does not have this part of HR, or the server does not know its address yet. A closed door is neither. */
export function isSwitchedOff(error: unknown): boolean {
  const { code, status } = describeError(error);
  return code === 'NOT_SWITCHED_ON' || status === 404;
}

/** The company does not have the new payroll, or it is switched off at the moment. Not for one record by its id, where a 404 says that it is gone. */
export const isPayrollOff = (error: unknown): boolean => isSwitchedOff(error) || describeError(error).code === 'PAYROLL_OFF';
/** Null in place of an answer that only a company with the new payroll has. */
export async function orPayrollOff<T>(read: () => Promise<T>): Promise<T | null> {
  try {
    return await read();
  } catch (error) {
    if (isPayrollOff(error)) return null;
    throw error;
  }
}
