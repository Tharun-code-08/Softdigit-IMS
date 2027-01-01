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

/**
 * For each expected line, the place of the reading line that names it, or -1. Lines named exactly are paired first, so a
 * line that was missed does not take its neighbour's ("Toor dal 1 kg" for "Moong dal 1 kg").
 */
function pairLines(expected: ExpectedLine[], actual: ReadingLine[]): number[] {
  const pairs = expected.map(() => -1);
  for (const over of [0.99, 0.5]) {
    expected.forEach((want, i) => {
      if (pairs[i] !== -1) return;
      let best = over;
      let bestIndex = -1;
      actual.forEach((line, index) => {
        if (pairs.includes(index)) return;
        const s = nameScore(want.names, line);
        if (s > best) {
          best = s;
          bestIndex = index;
        }
      });
      pairs[i] = bestIndex;
    });
  }
  return pairs;
}

/** Scores one reading against what was written. A line is matched to the best unused reading line that names it. */
export function scoreReading(expected: ExpectedReading, actual: Reading): CaseScore {
  const pairs = pairLines(expected.lines, actual.lines);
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
  for (const [i, want] of expected.lines.entries()) {
    const got = pairs[i] >= 0 ? actual.lines[pairs[i]] : null;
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
  score.extraLines = actual.lines.length - pairs.filter((index) => index >= 0).length;
  return score;
}

/** A paper that gave no reading: every clear line on it is missed, so a model that fails never looks better for it. */
export function scoreUnread(expected: ExpectedReading): CaseScore {
  const unreadableLines = expected.lines.filter((line) => line.unreadable).length;
  return {
    expectedLines: expected.lines.length,
    clearLines: expected.lines.length - unreadableLines,
    clearLinesRight: 0,
    clearLinesFound: 0,
    confidentNumbers: 0,
    confidentNumbersRight: 0,
    unreadableLines,
    unreadableHandled: 0,
    extraLines: 0,
    kindRight: expected.kind ? false : null,
  };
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

const EXPECTED = '.expected.json';

/** A test paper: its photos in page order, and the file that says what is written on it. */
export type TestPaper = { name: string; pages: string[]; expected: string };

/**
 * The papers in a folder, by its file names. "note.jpg" with "note.expected.json" is a paper of one page; "bill-1.jpg"
 * and "bill-2.jpg" with "bill.expected.json" are the two pages of one paper.
 */
export function papersIn(files: string[]): TestPaper[] {
  const described = new Set(files.filter((file) => file.endsWith(EXPECTED)).map((file) => file.slice(0, -EXPECTED.length)));
  const papers = new Map<string, Array<{ file: string; page: number }>>();
  for (const file of files) {
    const name = file.match(/^(.+)\.(?:jpe?g|png|webp)$/i)?.[1];
    if (!name) continue;
    const [, paper, page] = (described.has(name) ? null : name.match(/^(.+)-(\d+)$/)) ?? [name, name, '1'];
    if (!described.has(paper)) throw new Error(`${file} has no ${paper}${EXPECTED}`);
    papers.set(paper, [...(papers.get(paper) ?? []), { file, page: Number(page) }]);
  }
  return [...papers]
    .map(([name, pages]) => ({ name, pages: pages.sort((a, b) => a.page - b.page).map((p) => p.file), expected: name + EXPECTED }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** The same papers read once with one model and one effort. */
export type EvalRun = { model: string; effort: string; scores: CaseScore[]; notRead: number; inputTokens: number; outputTokens: number; micros: number; seconds: number };

/** The runs side by side, one line each: what was found, what was right, and what it cost. */
export function comparison(runs: EvalRun[]): string[] {
  const rows = runs.map((run) => {
    const total = addScores(run.scores);
    return [
      run.model,
      run.effort,
      `${total.cases - run.notRead}/${total.cases}`,
      `${total.clearLinesFound}/${total.clearLines}`,
      `${total.clearLinesRight}/${total.clearLines}`,
      String(total.extraLines),
      String(run.inputTokens),
      String(run.outputTokens),
      `${Math.round(run.seconds)} s`,
      `$${(run.micros / 1_000_000).toFixed(2)}`,
    ];
  });
  const table = [['Model', 'Effort', 'Papers read', 'Lines found', 'Lines right', 'Made up', 'Tokens in', 'Tokens out', 'Time', 'Cost'], ...rows];
  return table.map((row) => row.map((cell, column) => cell.padEnd(Math.max(...table.map((r) => r[column].length)))).join('  ').trimEnd());
}
