import { Prisma } from '@prisma/client';
import type { ChartAccount } from './statement-builders';

/** What formulas call a row: a letter, then letters, digits or underscores, at most 20 in all. */
export const CODE_PATTERN = /^[A-Z][A-Z0-9_]{0,19}$/;
const MAX_FORMULA = 300;

// ---------------------------------------------------------------------------------------------------------------
// Formulas: numbers, row codes, + − × ÷ and brackets. Parsed, never evaluated as code.

export type Formula =
  | { type: 'number'; value: Prisma.Decimal }
  | { type: 'ref'; code: string }
  | { type: 'neg'; arg: Formula }
  | { type: 'op'; op: '+' | '-' | '*' | '/'; left: Formula; right: Formula };

type Token = { kind: 'number' | 'code' | 'op' | 'open' | 'close'; text: string; at: number };

function tokenize(text: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < text.length) {
    const ch = text[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    const number = /^\d+(\.\d+)?/.exec(text.slice(i));
    if (number) {
      tokens.push({ kind: 'number', text: number[0], at: i });
      i += number[0].length;
      continue;
    }
    const code = /^[A-Za-z][A-Za-z0-9_]*/.exec(text.slice(i));
    if (code) {
      tokens.push({ kind: 'code', text: code[0].toUpperCase(), at: i });
      i += code[0].length;
      continue;
    }
    if ('+-*/×÷−'.includes(ch)) {
      tokens.push({ kind: 'op', text: ch === '×' ? '*' : ch === '÷' ? '/' : ch === '−' ? '-' : ch, at: i });
      i++;
      continue;
    }
    if (ch === '(' || ch === ')') {
      tokens.push({ kind: ch === '(' ? 'open' : 'close', text: ch, at: i });
      i++;
      continue;
    }
    throw new Error(`“${ch}” is not allowed (at ${i + 1})`);
  }
  return tokens;
}

/** Parses a formula, or throws an error a person can read. */
export function parseFormula(text: string): Formula {
  if (!text.trim()) throw new Error('The formula is empty');
  if (text.length > MAX_FORMULA) throw new Error(`A formula is at most ${MAX_FORMULA} characters`);
  const tokens = tokenize(text);
  let pos = 0;
  const peek = () => tokens[pos];
  const expression = (): Formula => {
    let left = term();
    while (peek()?.kind === 'op' && (peek().text === '+' || peek().text === '-')) {
      const op = tokens[pos++].text as '+' | '-';
      left = { type: 'op', op, left, right: term() };
    }
    return left;
  };
  const term = (): Formula => {
    let left = factor();
    while (peek()?.kind === 'op' && (peek().text === '*' || peek().text === '/')) {
      const op = tokens[pos++].text as '*' | '/';
      left = { type: 'op', op, left, right: factor() };
    }
    return left;
  };
  const factor = (): Formula => {
    const token = tokens[pos++];
    if (!token) throw new Error('The formula ends too soon');
    if (token.kind === 'op' && token.text === '-') return { type: 'neg', arg: factor() };
    if (token.kind === 'op' && token.text === '+') return factor();
    if (token.kind === 'number') return { type: 'number', value: new Prisma.Decimal(token.text) };
    if (token.kind === 'code') return { type: 'ref', code: token.text };
    if (token.kind === 'open') {
      const inner = expression();
      if (tokens[pos]?.kind !== 'close') throw new Error('A bracket is not closed');
      pos++;
      return inner;
    }
    throw new Error(`“${token.text}” is out of place (at ${token.at + 1})`);
  };
  const formula = expression();
  if (pos < tokens.length) throw new Error(`“${tokens[pos].text}” is out of place (at ${tokens[pos].at + 1})`);
  return formula;
}

/** The row codes a formula uses. */
export function formulaRefs(formula: Formula, into = new Set<string>()): Set<string> {
  if (formula.type === 'ref') into.add(formula.code);
  else if (formula.type === 'neg') formulaRefs(formula.arg, into);
  else if (formula.type === 'op') {
    formulaRefs(formula.left, into);
    formulaRefs(formula.right, into);
  }
  return into;
}

/** A formula's value: null when a row it uses has none, or on division by nil. */
export function evaluate(formula: Formula, valueOf: (code: string) => Prisma.Decimal | null): Prisma.Decimal | null {
  switch (formula.type) {
    case 'number':
      return formula.value;
    case 'ref':
      return valueOf(formula.code);
    case 'neg': {
      const v = evaluate(formula.arg, valueOf);
      return v === null ? null : v.neg();
    }
    case 'op': {
      const l = evaluate(formula.left, valueOf);
      const r = evaluate(formula.right, valueOf);
      if (l === null || r === null) return null;
      if (formula.op === '+') return l.add(r);
      if (formula.op === '-') return l.sub(r);
      if (formula.op === '*') return l.mul(r);
      return r.eq(0) ? null : l.div(r);
    }
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Templates

export type RowKind = 'HEADING' | 'ACCOUNTS' | 'FORMULA';
export type TemplateRow = {
  kind: RowKind;
  label: string;
  code?: string | null;
  accountIds?: string[];
  accountTypes?: string[];
  creditPositive?: boolean;
  formula?: string | null;
};

/**
 * Why a template's rows cannot stand, or null: codes well formed and used once; an accounts row with something to sum;
 * every formula parsed, using codes that exist, and no row depending on itself through others.
 */
export function rowsProblem(rows: TemplateRow[]): string | null {
  if (!rows.length) return 'Add at least one row';
  const codes = new Map<string, number>();
  for (const [i, row] of rows.entries()) {
    const at = `Row ${i + 1} (${row.label || 'no label'})`;
    if (!row.label.trim()) return `Row ${i + 1}: give it a label`;
    if (row.code) {
      if (!CODE_PATTERN.test(row.code)) return `${at}: a code is a capital letter, then capitals, digits or underscores (at most 20)`;
      if (codes.has(row.code)) return `${at}: the code ${row.code} is row ${codes.get(row.code)! + 1}'s already`;
      codes.set(row.code, i);
    }
    if (row.kind === 'ACCOUNTS' && !row.accountIds?.length && !row.accountTypes?.length) return `${at}: choose the accounts, groups or account types it adds up`;
    if (row.kind === 'FORMULA' && !row.formula?.trim()) return `${at}: give its formula`;
  }
  const deps = new Map<string, Set<string>>();
  for (const [i, row] of rows.entries()) {
    if (row.kind !== 'FORMULA') continue;
    let formula: Formula;
    try {
      formula = parseFormula(row.formula!);
    } catch (error) {
      return `Row ${i + 1} (${row.label}): ${(error as Error).message}`;
    }
    const refs = formulaRefs(formula);
    for (const ref of refs) if (!codes.has(ref)) return `Row ${i + 1} (${row.label}): no row has the code ${ref}`;
    if (row.code) deps.set(row.code, refs);
    else if (refs.size === 0) continue;
  }
  const cycle = findCycle(deps);
  return cycle ? `The formulas go round in a circle: ${cycle.join(' → ')}` : null;
}

function findCycle(deps: Map<string, Set<string>>): string[] | null {
  const state = new Map<string, 'visiting' | 'done'>();
  const path: string[] = [];
  const visit = (code: string): string[] | null => {
    if (state.get(code) === 'done') return null;
    if (state.get(code) === 'visiting') return [...path.slice(path.indexOf(code)), code];
    state.set(code, 'visiting');
    path.push(code);
    for (const next of deps.get(code) ?? []) {
      const found = visit(next);
      if (found) return found;
    }
    path.pop();
    state.set(code, 'done');
    return null;
  };
  for (const code of deps.keys()) {
    const found = visit(code);
    if (found) return found;
  }
  return null;
}

/** The postable accounts a row adds up: the accounts chosen, everything under the groups chosen, and every account of the types chosen. */
export function rowAccounts(row: Pick<TemplateRow, 'accountIds' | 'accountTypes'>, chart: ChartAccount[]): Set<string> {
  const children = new Map<string, string[]>();
  for (const a of chart) if (a.parentId) children.set(a.parentId, [...(children.get(a.parentId) ?? []), a.id]);
  const byId = new Map(chart.map((a) => [a.id, a]));
  const out = new Set<string>();
  const stack = [...(row.accountIds ?? [])];
  while (stack.length) {
    const id = stack.pop()!;
    const account = byId.get(id);
    if (!account) continue;
    if (!account.isGroup) out.add(id);
    stack.push(...(children.get(id) ?? []));
  }
  const types = new Set(row.accountTypes ?? []);
  if (types.size) for (const a of chart) if (!a.isGroup && a.accountType && types.has(a.accountType)) out.add(a.id);
  return out;
}

/**
 * Every row's value in each column. An accounts row sums its accounts' debit-positive amounts (turned round when it
 * shows credits positive); a formula row works on the rows it names, in the order they depend on each other; a heading
 * has none.
 */
export function runTemplate(rows: TemplateRow[], chart: ChartAccount[], columns: number, amountOf: (accountId: string, column: number) => Prisma.Decimal): (Prisma.Decimal | null)[][] {
  const values: (Prisma.Decimal | null)[][] = rows.map(() => Array.from({ length: columns }, () => null));
  const indexOf = new Map(rows.flatMap((r, i) => (r.code ? [[r.code, i] as const] : [])));
  for (const [i, row] of rows.entries()) {
    if (row.kind !== 'ACCOUNTS') continue;
    const accounts = [...rowAccounts(row, chart)];
    for (let c = 0; c < columns; c++) {
      const sum = accounts.reduce((total, id) => total.add(amountOf(id, c)), new Prisma.Decimal(0));
      values[i][c] = row.creditPositive ? sum.neg() : sum;
    }
  }
  const parsed = rows.map((r) => (r.kind === 'FORMULA' && r.formula ? parseFormula(r.formula) : null));
  const done = new Set<number>(rows.flatMap((r, i) => (r.kind === 'FORMULA' ? [] : [i])));
  const compute = (i: number, guard: Set<number>) => {
    if (done.has(i) || guard.has(i)) return;
    guard.add(i);
    for (const ref of formulaRefs(parsed[i]!)) {
      const j = indexOf.get(ref);
      if (j !== undefined) compute(j, guard);
    }
    for (let c = 0; c < columns; c++) values[i][c] = evaluate(parsed[i]!, (code) => (indexOf.has(code) ? values[indexOf.get(code)!][c] : null));
    done.add(i);
  };
  for (const [i] of rows.entries()) if (parsed[i]) compute(i, new Set());
  return values;
}
