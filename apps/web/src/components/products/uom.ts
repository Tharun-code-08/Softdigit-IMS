/**
 * Units offered by the product form. Values are the canonical stored spelling
 * (lower case); the API lower-cases every unit it receives, so legacy upper-case
 * records (PCS, KG) and imports read back as these values.
 */
export const UOM_OPTIONS = [
  { value: 'dz', label: 'Dozen (dz)' },
  { value: 'drm', label: 'Drum (drm)' },
  { value: 'ea', label: 'Each (ea)' },
  { value: 'grs', label: 'Gross (grs)' },
  { value: 'pk', label: 'Pack (pk)' },
  { value: 'pr', label: 'Pair (pr)' },
  { value: 'plt', label: 'Pallet (plt)' },
  { value: 'pcs', label: 'Piece (pcs)' },
  { value: 'roll', label: 'Roll (roll)' },
  { value: 'set', label: 'Set (set)' },
  { value: 'sht', label: 'Sheet (sht)' },
  { value: 'unit', label: 'Unit (unit)' },
  { value: 'day', label: 'Day (day)' },
  { value: 'hr', label: 'Hour (hr)' },
  { value: 'mon', label: 'Month (mon)' },
  { value: 'bbl', label: 'Barrel (bbl)' },
  { value: 'm3', label: 'Cubic Meter (m3)' },
  { value: 'floz', label: 'Fluid Ounce (fl oz)' },
  { value: 'gal', label: 'Gallon (gal)' },
  { value: 'l', label: 'Liter (L)' },
  { value: 'ml', label: 'Milliliter (ml)' },
  { value: 'g', label: 'Gram (g)' },
  { value: 'kg', label: 'Kilogram (kg)' },
  { value: 'mt', label: 'Metric Ton (MT)' },
  { value: 'mg', label: 'Milligram (mg)' },
  { value: 'oz', label: 'Ounce (oz)' },
] as const;

export type UomOption = { value: string; label: string };

/** Canonical unit spelling, matching the API: trimmed, single-spaced, lower case. */
export function normalizeUom(value: unknown): string {
  if (typeof value !== 'string') return '';
  return value.trim().replace(/\s+/g, ' ').toLowerCase();
}

/**
 * The form's unit options, plus the current value when it is not one of them
 * (e.g. an imported "nos"), so the select still shows the stored unit and a
 * save keeps it instead of dropping it.
 */
export function uomOptionsFor(current: unknown): UomOption[] {
  const value = normalizeUom(current);
  if (!value || UOM_OPTIONS.some((option) => option.value === value)) return [...UOM_OPTIONS];
  return [...UOM_OPTIONS, { value, label: value.toUpperCase() }];
}
