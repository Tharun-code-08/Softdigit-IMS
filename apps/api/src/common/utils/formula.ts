import { Prisma } from '@prisma/client';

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

/** A formula's value: null when something it uses has none, or on division by nil. */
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
