import type { Employee } from '@prisma/client';

type Record = Pick<Employee, 'status' | 'isActive' | 'exitDate'>;

/** Exited or archived. */
export const hasLeft = ({ status, isActive }: Pick<Record, 'status' | 'isActive'>) => status === 'EXITED' || !isActive;

/**
 * Whether somebody leaves with this change and no last working day is known, so that today must be written. Not for
 * somebody who had left before: nobody knows when, and today would say, and pay, that they worked until now.
 */
export const leavesWithoutDay = (before: Record | null, after: Record) => hasLeft(after) && !after.exitDate && !(before && hasLeft(before));
