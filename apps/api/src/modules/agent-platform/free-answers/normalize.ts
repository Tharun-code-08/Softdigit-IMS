/**
 * The form two ways of typing the same question share: lower case, no emoji or punctuation, single spaces.
 * Letters and marks of any script are kept (Devanagari vowel signs are marks).
 */
export function normalizeQuestion(text: string): string {
  return text
    .toLowerCase()
    .replace(/[’']/g, '')
    .replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ')
    .trim();
}
