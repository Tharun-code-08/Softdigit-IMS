import { HttpException, HttpStatus } from '@nestjs/common';
import { z } from 'zod';

const MAX_ITEMS = 200;
const key = z.string().min(1).max(100);
const keyList = z.array(key).max(MAX_ITEMS);
const filterScalar = z.union([z.string().max(500), z.number(), z.boolean(), z.null()]);
const savedViews = z.array(z.strictObject({ name: z.string().trim().min(1).max(60), filters: z.record(key, filterScalar) })).max(20);

// Strict: preferences are personal UI state only, so any key outside this list
// (e.g. an attempt to toggle modules or mandatory fields) is rejected.
export const userPreferencesSchema = z.strictObject({
  columnOrder: keyList.optional(),
  hiddenColumns: keyList.optional(),
  defaultSort: z
    .strictObject({ field: key, direction: z.enum(['asc', 'desc']) })
    .optional(),
  defaultFilters: z
    .record(key, z.union([filterScalar, z.array(filterScalar).max(MAX_ITEMS)]))
    .optional(),
  pinned: keyList.optional(),
  order: keyList.optional(),
  /** Filters of a list, kept under a name. */
  savedViews: savedViews.optional(),
  /** The same for the other lists of an app that has several, such as the deals beside the leads. */
  moreViews: z.partialRecord(z.enum(['deals', 'people', 'organisations']), savedViews).optional(),
});

/** Personal display overrides only; currency and statutory formats are tenant policy. */
export const regionalPresentationPreferencesSchema = z.strictObject({
  locale: z.string().min(2).max(35).optional(),
  timeZone: z.string().min(1).max(64).optional(),
});

/** What the person has already been shown, so it is not shown again on another browser or device. */
export const uiPreferencesSchema = z.strictObject({
  walkthroughSeen: z.boolean().optional(),
});

export type UiPreferences = z.infer<typeof uiPreferencesSchema>;

export type RegionalPresentationPreferences = z.infer<typeof regionalPresentationPreferencesSchema>;

export type UserPreferences = z.infer<typeof userPreferencesSchema>;

export class InvalidPreferencesException extends HttpException {
  constructor(public readonly details: { path: string; message: string }[]) {
    super({ message: 'Invalid preferences', code: 'INVALID_PREFERENCES', details }, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

export function parseUserPreferences(input: unknown): UserPreferences {
  const result = userPreferencesSchema.safeParse(input);
  if (!result.success) {
    throw new InvalidPreferencesException(
      result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })),
    );
  }
  return result.data;
}

export function parseRegionalPresentationPreferences(input: unknown): RegionalPresentationPreferences {
  const result = regionalPresentationPreferencesSchema.safeParse(input);
  if (!result.success) {
    throw new InvalidPreferencesException(result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })));
  }
  return result.data;
}

export function parseUiPreferences(input: unknown): UiPreferences {
  const result = uiPreferencesSchema.safeParse(input);
  if (!result.success) {
    throw new InvalidPreferencesException(result.error.issues.map((issue) => ({ path: issue.path.join('.'), message: issue.message })));
  }
  return result.data;
}

export const SIDEBAR_PREFERENCE_SCOPE = 'sidebar';
export const REGIONAL_PREFERENCE_SCOPE = 'regional';
export const UI_PREFERENCE_SCOPE = 'ui';

/** Each scope has its own shape; every other scope is a list's columns, sort and filters. */
export function parsePreferencesForScope(scope: string, input: unknown): UserPreferences {
  if (scope === REGIONAL_PREFERENCE_SCOPE) return parseRegionalPresentationPreferences(input) as UserPreferences;
  if (scope === UI_PREFERENCE_SCOPE) return parseUiPreferences(input) as UserPreferences;
  return parseUserPreferences(input);
}

/** Drops hidden columns the business config makes mandatory; applied on every read. */
export function applyMandatoryColumns(
  prefs: UserPreferences,
  mandatoryColumns: ReadonlySet<string>,
): UserPreferences {
  if (!prefs.hiddenColumns?.length || mandatoryColumns.size === 0) return prefs;
  return { ...prefs, hiddenColumns: prefs.hiddenColumns.filter((column) => !mandatoryColumns.has(column)) };
}
