/** Taking a line out of a document and putting it back, by the key it has on the screen. Tested in lines.test.ts. */
type Line = { key: string };

export const withoutLine = <T extends Line>(lines: readonly T[], key: string): T[] => lines.filter((line) => line.key !== key);

/** Back to its place, as far as there still is one. Nothing changes when it is there again already, such as a product that was added once more. */
export function backAt<T>(lines: readonly T[], line: T, at: number, idOf: (line: T) => string): T[] {
  if (lines.some((one) => idOf(one) === idOf(line))) return [...lines];
  return [...lines.slice(0, at), line, ...lines.slice(at)];
}
/** The same for lines that are known by their key. */
export const putBack = <T extends Line>(lines: readonly T[], line: T, at: number): T[] => backAt(lines, line, at, ({ key }) => key);
