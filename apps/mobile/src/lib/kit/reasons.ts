/** Why something is undone or sent back, as the server takes it. Tested in reasons.test.ts. */
export const REASON_MOST = 500;
const REASON_LEAST = 3;

export function reasonProblem(reason: string): string | null {
  const letters = reason.trim().length;
  if (letters === 0) return 'Say why';
  if (letters < REASON_LEAST) return `Say why in at least ${REASON_LEAST} letters`;
  return letters > REASON_MOST ? `At most ${REASON_MOST} letters` : null;
}
