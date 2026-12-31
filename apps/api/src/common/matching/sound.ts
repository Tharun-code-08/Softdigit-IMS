/**
 * How a word sounds, whatever letters it is written in: "Blue", "ब्लू" and "ப்ளூ" are all PL; "kadugu" and "கடுகு" are both KTK. Only
 * the consonants, in the few groups that Tamil letters tell apart (its ப is both p and b), so it is a hint across scripts and
 * never a comparison of two words of one script.
 */
const DEVANAGARI: Record<string, string> = {};
const TAMIL: Record<string, string> = {};
const group = (map: Record<string, string>, letters: string, code: string) => [...letters].forEach((l) => (map[l] = code));
for (const [letters, code] of [['कखगघ', 'K'], ['चछजझशषस', 'S'], ['टठडढतथदध', 'T'], ['ङञणन', 'N'], ['पफबभ', 'P'], ['म', 'M'], ['र', 'R'], ['लळ', 'L'], ['व', 'V']] as const) group(DEVANAGARI, letters, code);
for (const [letters, code] of [['க', 'K'], ['சஜஷஸஶ', 'S'], ['டத', 'T'], ['ஙஞணநன', 'N'], ['ப', 'P'], ['ம', 'M'], ['ரற', 'R'], ['லளழ', 'L'], ['வ', 'V']] as const) group(TAMIL, letters, code);
const LATIN: Record<string, string> = { b: 'P', p: 'P', f: 'P', k: 'K', q: 'K', t: 'T', d: 'T', s: 'S', z: 'S', j: 'S', m: 'M', n: 'N', l: 'L', r: 'R', v: 'V', w: 'V' };

export const isIndic = (word: string): boolean => {
  const c = word.charCodeAt(0);
  return c >= 0x0900 && c <= 0x0dff;
};

/** `hard`: a "g" before e or i as in "giri", not as in "agency". */
function ofLatin(word: string, hard = false): string {
  let out = '';
  for (let i = 0; i < word.length; i++) {
    const [c, next] = [word[i]!, word[i + 1] ?? ''];
    if ('aeiou'.includes(c)) out += i ? '.' : 'A';
    else if (next === 'h' && 'psc'.includes(c)) {
      out += c === 'p' ? 'P' : 'S';
      i++;
    } else if (c === 'g' && (hard || next === 'g' || word[i - 1] === 'g')) out += 'K';
    else if (c === 'c' || c === 'g') out += 'eiy'.includes(next) && next ? 'S' : 'K';
    else if (c === 'x') out += 'KS';
    else if (c === 'y') out += '.';
    else out += LATIN[c] ?? '';
  }
  return out;
}

function ofIndic(word: string): string {
  let out = '';
  for (const c of word) {
    const at = c.charCodeAt(0);
    const code = DEVANAGARI[c] ?? TAMIL[c];
    if (code) out += `${code}.`;
    // A silent consonant: the vowel each one carries is not said.
    else if (c === '्' || c === '்') out = out.replace(/\.$/, '');
    // Vowels that stand on their own.
    else if ((at >= 0x0904 && at <= 0x0914) || (at >= 0x0b85 && at <= 0x0b94)) out += out ? '.' : 'A';
    else if (c === 'ं' || c === 'ँ') out += 'N';
  }
  return out;
}

// A doubled letter is one sound ("kk", "க்க"); with a vowel between them they are two.
const consonants = (raw: string) => raw.replace(/([A-Z])\1+/g, '$1').replace(/\./g, '').replace(/N(?=P)/g, 'M');

const KNOWN = new Map<string, string>();
/** The sound of a word in English, Hindi or Tamil letters; empty when it has none (a figure, another script). */
export function soundKey(word: string): string {
  const known = KNOWN.get(word);
  if (known !== undefined) return known;
  const raw = isIndic(word) ? ofIndic(word.normalize('NFC')) : /^[a-z]+$/.test(word) ? ofLatin(word) : '';
  const key = consonants(raw);
  if (KNOWN.size > 50_000) KNOWN.clear();
  KNOWN.set(word, key);
  return key;
}

/** Whether two words of different scripts sound the same. A Tamil word may carry an ending ("ஏஜென்சீஸிடம்": at the agencies). */
export function soundsAlike(a: string, b: string): boolean {
  if (isIndic(a) === isIndic(b)) return false;
  const [indic, word] = isIndic(a) ? [soundKey(a), b] : [soundKey(b), a];
  const sounds = [soundKey(word), ...(/g[eiy]/.test(word) ? [consonants(ofLatin(word, true))] : [])];
  return sounds.some((latin) => latin.length >= 2 && (indic === latin || (latin.length >= 3 && indic.length <= latin.length + 3 && indic.startsWith(latin))));
}
