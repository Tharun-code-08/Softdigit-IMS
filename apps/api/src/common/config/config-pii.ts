import type { ConfigIssue } from './config-snapshot';

/**
 * Personal data detection for tenant config values (#172, item 10).
 *
 * Config is shown to every user of the company, copied into exports, templates and
 * audit rows, and kept forever in published versions, so it must not hold personal
 * data. Schemas already narrow most values to keys, enums and numbers; this checks the
 * free text that is left (labels, option labels, default values) at the points where
 * admins write it: drafts, custom field definitions and imports.
 *
 * It finds the identifiers that are personal data on their own and is tuned against
 * false positives: Aadhaar and card numbers must pass their checksums, and only
 * individual PANs (holder type P) count, so business PANs and GSTINs are allowed.
 * Names and addresses cannot be told apart from ordinary labels and are not detected.
 *
 * Every pattern is fixed-length or has bounded repetition, so a scan is linear in the
 * length of the string.
 */

type Detector = { kind: string; pattern: RegExp; accept?: (match: string) => boolean };

/** Deeper than any config schema nests; anything deeper is refused, not skipped. */
const MAX_DEPTH = 32;

const digitsOf = (value: string) => value.replace(/\D/g, '');

/** Luhn check, used by payment card numbers. */
function passesLuhn(digits: string): boolean {
  let sum = 0;
  for (let i = 0; i < digits.length; i += 1) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) digit -= 9;
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

const VERHOEFF_D = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 2, 3, 4, 0, 6, 7, 8, 9, 5],
  [2, 3, 4, 0, 1, 7, 8, 9, 5, 6],
  [3, 4, 0, 1, 2, 8, 9, 5, 6, 7],
  [4, 0, 1, 2, 3, 9, 5, 6, 7, 8],
  [5, 9, 8, 7, 6, 0, 4, 3, 2, 1],
  [6, 5, 9, 8, 7, 1, 0, 4, 3, 2],
  [7, 6, 5, 9, 8, 2, 1, 0, 4, 3],
  [8, 7, 6, 5, 9, 3, 2, 1, 0, 4],
  [9, 8, 7, 6, 5, 4, 3, 2, 1, 0],
];
const VERHOEFF_P = [
  [0, 1, 2, 3, 4, 5, 6, 7, 8, 9],
  [1, 5, 7, 6, 2, 8, 3, 0, 9, 4],
  [5, 8, 0, 3, 7, 9, 6, 2, 1, 4],
  [8, 9, 1, 6, 0, 4, 3, 5, 2, 7],
  [9, 4, 5, 3, 1, 2, 6, 8, 7, 0],
  [4, 2, 8, 6, 5, 7, 3, 9, 0, 1],
  [2, 7, 9, 3, 8, 0, 6, 4, 1, 5],
  [7, 0, 4, 6, 9, 1, 3, 2, 5, 8],
];

/** Verhoeff check, which UIDAI uses for the last digit of an Aadhaar number. */
function passesVerhoeff(digits: string): boolean {
  let check = 0;
  for (let i = 0; i < digits.length; i += 1) {
    const digit = Number(digits[digits.length - 1 - i]);
    check = VERHOEFF_D[check][VERHOEFF_P[i % 8][digit]];
  }
  return check === 0;
}

// Digit runs may be grouped by single spaces or hyphens. The look-arounds stop a
// match from starting or ending inside a longer number.
const NOT_AFTER_DIGIT = String.raw`(?<!\d[\s-]?)`;
const NOT_BEFORE_DIGIT = String.raw`(?![\s-]?\d)`;

const DETECTORS: readonly Detector[] = [
  {
    kind: 'an email address',
    // One local character is enough to detect an address and keeps the scan linear.
    pattern: /[\w.%+-]@[A-Za-z0-9-]+\.[A-Za-z]{2,}/g,
  },
  {
    kind: 'a card number',
    pattern: new RegExp(String.raw`${NOT_AFTER_DIGIT}\d(?:[\s-]?\d){12,18}${NOT_BEFORE_DIGIT}`, 'g'),
    accept: (match) => passesLuhn(digitsOf(match)),
  },
  {
    kind: 'an Aadhaar number',
    pattern: new RegExp(String.raw`${NOT_AFTER_DIGIT}[2-9]\d{3}[\s-]?\d{4}[\s-]?\d{4}${NOT_BEFORE_DIGIT}`, 'g'),
    accept: (match) => passesVerhoeff(digitsOf(match)),
  },
  {
    kind: 'an individual PAN',
    // Fourth letter P is an individual; companies, firms and trusts use other letters.
    pattern: /(?<![A-Za-z0-9])[A-Z]{3}P[A-Z]\d{4}[A-Z](?![A-Za-z0-9])/g,
  },
  {
    kind: 'a phone number',
    // An international number written with +, or an Indian mobile (starts 6-9).
    pattern: new RegExp(
      String.raw`(?<![\w+])\+[1-9]\d{0,2}(?:[\s-]?\d){6,12}${NOT_BEFORE_DIGIT}` +
        String.raw`|${NOT_AFTER_DIGIT}(?<!\+)0?[6-9]\d{4}[\s-]?\d{5}${NOT_BEFORE_DIGIT}`,
      'g',
    ),
  },
];

/** `parent.key`, or just `key` at the top level. */
const pathOf = (parent: string, key: string | number) => (parent ? `${parent}.${key}` : String(key));

/** The first kind of personal data found in the text, if any. */
function detect(text: string): string | null {
  for (const { kind, pattern, accept } of DETECTORS) {
    for (const match of text.matchAll(pattern)) {
      if (!accept || accept(match[0])) return kind;
    }
  }
  return null;
}

/**
 * One issue per string in `value` that holds personal data, at that string's path
 * under `path` (which may be empty).
 * Messages name the kind of data, never the value, so the data is not copied into
 * responses or logs.
 */
export function configPiiIssues(value: unknown, path: string): ConfigIssue[] {
  const issues: ConfigIssue[] = [];
  const visit = (node: unknown, at: string, depth: number): void => {
    if (depth > MAX_DEPTH) {
      issues.push({ path: at, message: 'Value is nested too deeply to check for personal data' });
      return;
    }
    if (typeof node === 'string') {
      const kind = detect(node);
      if (kind) {
        issues.push({
          path: at,
          message: `Looks like ${kind}. Config is visible to everyone in the company and copied into exports; remove the personal data`,
        });
      }
      return;
    }
    if (Array.isArray(node)) {
      node.forEach((item, index) => visit(item, pathOf(at, index), depth + 1));
      return;
    }
    if (typeof node === 'object' && node !== null) {
      for (const [key, item] of Object.entries(node)) visit(item, pathOf(at, key), depth + 1);
    }
  };
  visit(value, path, 0);
  return issues;
}

/**
 * The free text of a custom field definition: its label, option labels and values,
 * and default value. Keys, roles and validation rules are constrained by the schema;
 * a `pattern` is regex syntax, not data.
 */
export function customFieldPiiIssues(
  field: { label?: unknown; options?: unknown; defaultValue?: unknown },
  path: string,
): ConfigIssue[] {
  return (['label', 'options', 'defaultValue'] as const).flatMap((key) =>
    field[key] === undefined ? [] : configPiiIssues(field[key], pathOf(path, key)),
  );
}
