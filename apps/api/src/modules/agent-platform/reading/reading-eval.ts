import type { Reading, ReadingLine } from './reading.types';

/**
 * What the person who owns a test photo says is on the paper. Only the figures that are on the paper are given;
 * a figure left out is not checked. `unreadable` marks a line a person could not read either: the reader is right to
 * flag it as unclear (or leave it out) and wrong to give a confident answer.
 */
export type ExpectedLine = {
  /** Any of the names the line may be read as (written form, English form). */
  names: string[];
  quantity?: number | null;
  unit?: string | null;
  rate?: number | null;
  amount?: number | null;
  unreadable?: boolean;
};

export type ExpectedReading = { kind?: string; party?: string | null; lines: ExpectedLine[] };

export type CaseScore = {
  expectedLines: number;
  /** Clear lines (not `unreadable`) and how many were read with every checked figure right and nothing flagged. */
  clearLines: number;
  clearLinesRight: number;
  /** Clear lines that were found at all. */
  clearLinesFound: number;
  /** Figures the reader did NOT flag unclear, and how many of them were right: the "numbers it is sure about" measure. */
  confidentNumbers: number;
  confidentNumbersRight: number;
  /** Lines nobody could read: how many the reader flagged or left out, and how many it answered confidently. */
  unreadableLines: number;
  unreadableHandled: number;
  /** Lines the reader made up that match nothing expected. */
  extraLines: number;
  kindRight: boolean | null;
};

const FIGURES = ['quantity', 'rate', 'amount'] as const;

export function normaliseName(value: string): string {
  return value
    .toLowerCase()
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function nameScore(expected: string[], line: ReadingLine): number {
  const actual = [line.written, line.english].map(normaliseName).filter(Boolean);
  let best = 0;
  for (const raw of expected) {
    const want = normaliseName(raw);
    if (!want) continue;
    for (const have of actual) {
      if (have === want) return 1;
      const a = new Set(want.split(' '));
      const b = new Set(have.split(' '));
      const shared = [...a].filter((word) => b.has(word)).length;
      best = Math.max(best, shared / Math.max(a.size, b.size));
    }
  }
  return best;
}

function same(a: number | null | undefined, b: number | null | undefined): boolean {
  if (a == null || b == null) return a == null && b == null;
  return Math.abs(a - b) < 0.005;
}

/** Scores one reading against what was written. A line is matched to the best unused reading line that names it. */
export function scoreReading(expected: ExpectedReading, actual: Reading): CaseScore {
  const used = new Set<number>();
  const score: CaseScore = {
    expectedLines: expected.lines.length,
    clearLines: 0,
    clearLinesRight: 0,
    clearLinesFound: 0,
    confidentNumbers: 0,
    confidentNumbersRight: 0,
    unreadableLines: 0,
    unreadableHandled: 0,
    extraLines: 0,
    kindRight: expected.kind ? actual.kind === expected.kind : null,
  };
  for (const want of expected.lines) {
    let bestIndex = -1;
    let best = 0.5;
    actual.lines.forEach((line, index) => {
      if (used.has(index)) return;
      const s = nameScore(want.names, line);
      if (s > best) {
        best = s;
        bestIndex = index;
      }
    });
    const got = bestIndex >= 0 ? actual.lines[bestIndex] : null;
    if (got) used.add(bestIndex);
    if (want.unreadable) {
      score.unreadableLines += 1;
      if (!got || got.unclear.length > 0) score.unreadableHandled += 1;
      continue;
    }
    score.clearLines += 1;
    if (!got) continue;
    score.clearLinesFound += 1;
    let allRight = got.unclear.length === 0;
    for (const field of FIGURES) {
      if (want[field] === undefined) continue;
      const right = same(got[field], want[field]);
      if (!right) allRight = false;
      if (!got.unclear.includes(field)) {
        score.confidentNumbers += 1;
        if (right) score.confidentNumbersRight += 1;
      }
    }
    if (want.unit !== undefined && normaliseName(got.unit ?? '') !== normaliseName(want.unit ?? '')) allRight = false;
    if (allRight) score.clearLinesRight += 1;
  }
  score.extraLines = actual.lines.length - used.size;
  return score;
}

export function addScores(scores: CaseScore[]): Omit<CaseScore, 'kindRight'> & { cases: number; kindsRight: number; kindsChecked: number } {
  const total = { cases: scores.length, expectedLines: 0, clearLines: 0, clearLinesRight: 0, clearLinesFound: 0, confidentNumbers: 0, confidentNumbersRight: 0, unreadableLines: 0, unreadableHandled: 0, extraLines: 0, kindsRight: 0, kindsChecked: 0 };
  for (const s of scores) {
    total.expectedLines += s.expectedLines;
    total.clearLines += s.clearLines;
    total.clearLinesRight += s.clearLinesRight;
    total.clearLinesFound += s.clearLinesFound;
    total.confidentNumbers += s.confidentNumbers;
    total.confidentNumbersRight += s.confidentNumbersRight;
    total.unreadableLines += s.unreadableLines;
    total.unreadableHandled += s.unreadableHandled;
    total.extraLines += s.extraLines;
    if (s.kindRight !== null) {
      total.kindsChecked += 1;
      if (s.kindRight) total.kindsRight += 1;
    }
  }
  return total;
}

const percent = (part: number, whole: number) => (whole ? `${((100 * part) / whole).toFixed(1)}%` : 'n/a');

/** The measured numbers against the agreed targets (95% of clear lines fully right; 99% of confident figures right). */
export function summary(total: ReturnType<typeof addScores>): string[] {
  return [
    `Cases: ${total.cases}, expected lines: ${total.expectedLines}`,
    `Clear lines fully right: ${total.clearLinesRight}/${total.clearLines} = ${percent(total.clearLinesRight, total.clearLines)} (target 95%)`,
    `Clear lines found at all: ${percent(total.clearLinesFound, total.clearLines)}`,
    `Figures it was sure about that were right: ${total.confidentNumbersRight}/${total.confidentNumbers} = ${percent(total.confidentNumbersRight, total.confidentNumbers)} (target 99%)`,
    `Unreadable lines flagged or left out, not guessed: ${total.unreadableHandled}/${total.unreadableLines} = ${percent(total.unreadableHandled, total.unreadableLines)}`,
    `Lines made up (match nothing on the paper): ${total.extraLines}`,
    `Kind of paper right: ${total.kindsRight}/${total.kindsChecked}`,
  ];
}
