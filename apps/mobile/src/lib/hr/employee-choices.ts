import type { Department } from '@/lib/hr/employee-types';
import type { Named } from '@/lib/hr/home-types';

/** What the fields of a staff record offer to choose from. '' stands for nothing chosen. */
type Option = { value: string; label: string };

/** Keeps the own choice of a record in the list when it is no longer offered, so the field never looks empty. */
export const withCurrent = (options: readonly Option[], current: Option | null): Option[] =>
  current && current.value && !options.some(({ value }) => value === current.value) ? [...options, current] : [...options];

/** `none`: the words for nothing. */
export const wordOptions = (words: readonly string[], none: string, current: string): Option[] =>
  withCurrent([{ value: '', label: none }, ...words.map((word) => ({ value: word, label: word }))], { value: current, label: current });

/** A department in the archive is not offered any more, but it can still stand in a record. */
export const departmentOptions = (all: readonly Department[] | undefined, current: Named | null | undefined): Option[] =>
  withCurrent([{ value: '', label: 'No department' }, ...(all ?? []).filter(({ isActive }) => isActive).map(({ id, name }) => ({ value: id, label: name }))], current ? { value: current.id, label: current.name } : null);
