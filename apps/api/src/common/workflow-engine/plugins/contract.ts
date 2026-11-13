/**
 * The connector contract (E12, #190). Every action and condition a workflow
 * node can use declares a version and the parameters it accepts, so a saved
 * workflow is checked against what will actually run: a misspelled or
 * mistyped parameter is a 422 at save time, not a silent no-op in production.
 */

export type ParamType = 'string' | 'number' | 'boolean' | 'object';

export interface ParamSpec {
  readonly type: ParamType;
  readonly required?: boolean;
  readonly description: string;
}

export interface Contract {
  /** Bumped when the meaning of the parameters changes. */
  readonly version: number;
  readonly params: Readonly<Record<string, ParamSpec>>;
  /** Strict contracts refuse parameters they don't declare. */
  readonly strict: boolean;
  readonly description: string;
}

/** A permissive contract, for plugins that own their options elsewhere (e.g. the dispatch pipeline). */
export const OPEN_CONTRACT: Contract = { version: 1, params: {}, strict: false, description: '' };

export type ParamIssue = { code: 'UNKNOWN_PARAM' | 'MISSING_PARAM' | 'BAD_PARAM'; param: string; message: string };

const typeOf = (v: unknown): ParamType | 'array' | 'null' | 'other' =>
  v === null ? 'null' : Array.isArray(v) ? 'array' : (['string', 'number', 'boolean', 'object'] as const).find((t) => typeof v === t) ?? 'other';

/** Check node params against a contract; every problem is returned, not just the first. */
export function validateParams(contract: Contract, params: Readonly<Record<string, unknown>> | undefined, subject: string): ParamIssue[] {
  const issues: ParamIssue[] = [];
  const given = params ?? {};
  for (const [name, spec] of Object.entries(contract.params)) {
    const value = given[name];
    if (value === undefined) {
      if (spec.required) issues.push({ code: 'MISSING_PARAM', param: name, message: `${subject} needs "${name}" (${spec.type})` });
      continue;
    }
    if (typeOf(value) !== spec.type) {
      issues.push({ code: 'BAD_PARAM', param: name, message: `${subject}: "${name}" must be a ${spec.type}` });
    }
  }
  if (contract.strict) {
    for (const name of Object.keys(given)) {
      if (!(name in contract.params)) {
        const known = Object.keys(contract.params);
        issues.push({
          code: 'UNKNOWN_PARAM',
          param: name,
          message: `${subject} has no parameter "${name}"${known.length ? ` (it takes ${known.join(', ')})` : ' (it takes none)'}`,
        });
      }
    }
  }
  return issues;
}
