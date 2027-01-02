/**
 * The numbers and the words of a spoken sentence, whether the speech service wrote "1,250", "twelve hundred fifty", "ढाई सौ" or
 * "ஆயிரத்து இருநூற்றைம்பது". It knows the number words that the sentences of the trial need and those that sound like them; one
 * it does not know stays a word, so the number counts as not heard.
 */

/** `unsure`: the word also means something else ("दो" is two and "give"), so it counts only where that number was said. */
export type HeardNumber = { value: number; unsure?: boolean };
export type Heard = { numbers: HeardNumber[]; words: string[] };

/** Numbers that nothing smaller follows. */
const WHOLE: Record<string, string> = {
  0: 'zero शून्य ज़ीरो',
  1: 'one एक ஒன்று ஒண்ணு ஒரு',
  2: 'two दो இரண்டு ரெண்டு',
  3: 'three तीन மூன்று மூணு',
  4: 'four चार நான்கு நாலு',
  5: 'five पाँच ஐந்து அஞ்சு',
  6: 'six छह छः छे ஆறு',
  7: 'seven सात ஏழு',
  8: 'eight आठ எட்டு',
  9: 'nine नौ ஒன்பது ஒம்பது',
  10: 'ten दस பத்து',
  11: 'eleven ग्यारह பதினொன்று பதினொண்ணு',
  12: 'twelve बारह பன்னிரண்டு பன்னிரெண்டு பன்னெண்டு பனிரெண்டு',
  13: 'thirteen तेरह பதின்மூன்று பதிமூன்று பதிமூணு',
  14: 'fourteen चौदह பதினான்கு பதினாலு',
  15: 'fifteen पंद्रह पन्द्रह பதினைந்து பதினஞ்சு',
  16: 'sixteen सोलह பதினாறு',
  17: 'seventeen सत्रह பதினேழு',
  18: 'eighteen अठारह अट्ठारह பதினெட்டு',
  19: 'nineteen उन्नीस பத்தொன்பது பத்தொம்பது',
  20: 'बीस இருபது',
  24: 'चौबीस இருபத்துநான்கு இருபத்திநான்கு இருபத்திநாலு',
  25: 'पच्चीस இருபத்தைந்து இருபத்தஞ்சு',
  30: 'तीस முப்பது',
  35: 'पैंतीस முப்பத்தைந்து முப்பத்தஞ்சு',
  36: 'छत्तीस முப்பத்தாறு',
  40: 'चालीस நாற்பது நாப்பது',
  46: 'छियालीस நாற்பத்தாறு நாப்பத்தாறு',
  50: 'पचास ஐம்பது அம்பது',
  53: 'तिरपन तिरेपन ஐம்பத்துமூன்று ஐம்பத்திமூன்று அம்பத்திமூணு',
  58: 'अट्ठावन अठावन ஐம்பத்தெட்டு அம்பத்தெட்டு',
  60: 'साठ அறுபது',
  70: 'सत्तर எழுபது',
  80: 'अस्सी எண்பது எம்பது',
  90: 'नब्बे தொண்ணூறு',
  95: 'पचानवे पंचानवे पंचानबे தொண்ணூற்றைந்து தொண்ணூத்தஞ்சு',
  100: 'நூறு',
  110: 'நூற்றிப்பத்து நூத்திப்பத்து',
  200: 'இருநூறு',
  205: 'இருநூற்றைந்து இருநூத்தஞ்சு',
  250: 'இருநூற்றைம்பது இருநூத்தம்பது',
  300: 'முந்நூறு முன்னூறு',
  380: 'முன்னூற்றெண்பது முன்னூத்தெண்பது',
  500: 'ஐநூறு ஐந்நூறு',
  0.5: 'half आधा आधी அரை',
  1.5: 'डेढ़ ஒன்றரை ஒண்ணரை',
  2.5: 'ढाई இரண்டரை ரெண்டரை',
};

/** Numbers that a smaller one may follow: "twenty five", "இருநூத்தி அஞ்சு", "பன்னிரண்டாயிரத்து ஐம்பது". */
const BEGUN: Record<string, string> = {
  20: 'twenty இருபத்தி இருபத்து',
  30: 'thirty முப்பத்தி முப்பத்து',
  40: 'forty நாற்பத்தி நாற்பத்து நாப்பத்தி',
  50: 'fifty ஐம்பத்தி ஐம்பத்து அம்பத்தி',
  60: 'sixty அறுபத்தி',
  70: 'seventy எழுபத்தி',
  80: 'eighty எண்பத்தி',
  90: 'ninety தொண்ணூற்றி தொண்ணூத்தி',
  100: 'நூற்றி நூற்று நூத்தி',
  200: 'இருநூற்றி இருநூற்று இருநூத்தி',
  300: 'முந்நூற்றி முந்நூற்று முன்னூற்றி முன்னூற்று முன்னூத்தி',
  5000: 'ஐயாயிரம் ஐந்தாயிரம் அஞ்சாயிரம்',
  12000: 'பன்னிரண்டாயிரம் பன்னிரண்டாயிரத்து பன்னிரெண்டாயிரம் பன்னிரெண்டாயிரத்து பன்னெண்டாயிரம் பன்னெண்டாயிரத்தி',
  15000: 'பதினைந்தாயிரம் பதினஞ்சாயிரம்',
  16000: 'பதினாறாயிரம்',
  60000: 'அறுபதாயிரம்',
};

/** Words that multiply what stands before them: "ढाई सौ", "12 thousand". */
const TIMES: Record<string, string> = {
  100: 'hundred सौ',
  1000: 'thousand हज़ार ஆயிரம் ஆயிரத்து ஆயிரத்தி',
  100000: 'lakh lakhs लाख லட்சம் லட்சத்து லட்சத்தி',
  10000000: 'crore करोड़ கோடி',
};

/** Words for the same thing in other letters, which do not sound the same: "₹", "रुपये" and "ரூபாய்". */
const SAME: Record<string, string> = {
  kg: 'kg kgs kilo kilos kilogram kilograms किलो किलोग्राम கிலோ',
  litre: 'litre litres liter liters ltr लीटर லிட்டர்',
  rupees: 'rupees rupee rs रुपये रुपए रुपया ரூபாய் ரூபா',
  percent: 'percent प्रतिशत परसेंट फीसदी சதவீதம் சதவிகிதம் பர்சன்ட்',
};

/** One spelling for a word that Hindi writes in two ("हज़ार" and "हजार", "पाँच" and "पांच"). */
const plain = (word: string) => word.normalize('NFC').replace(/\u093c/g, '').replace(/\u0901/g, '\u0902');
const byWord = (lists: Record<string, string>): Array<[string, string]> => Object.entries(lists).flatMap(([key, words]) => words.split(' ').map((word): [string, string] => [plain(word), key]));

type Value = { value: number; /** What may still be added is smaller than this. */ room: number };
const roomOf = (value: string) => 10 ** /0*$/.exec(value)![0].length;
const VALUES = new Map<string, Value>([
  ...byWord(WHOLE).map(([word, value]): [string, Value] => [word, { value: Number(value), room: 1 }]),
  ...byWord(BEGUN).map(([word, value]): [string, Value] => [word, { value: Number(value), room: roomOf(value) }]),
]);
const MULTIPLIERS = new Map(byWord(TIMES).map(([word, times]): [string, number] => [word, Number(times)]));
const SAME_WORD = new Map(byWord(SAME));
const UNSURE = new Set(['one', 'एक', 'दो', 'ஒரு'].map(plain));
const POINT = new Set(['point', 'पॉइंट', 'पॉइन्ट', 'दशमलव', 'பாயிண்ட்', 'புள்ளி'].map(plain));
/** "साढ़े तीन": half more than the number that follows. */
const HALF_MORE = plain('साढ़े');
/** Stands for "and a half" behind a number. */
const AND_A_HALF = 'andahalf';

// A figure with its commas, the Indian ones too ("1,16,000"), or a word, or a sign that ends a number.
const PIECES = /\d{1,3}(?:,\d{2,3})*,\d{3}(?!\d)(?:\.\d+)?|\d+(?:\.\d+)?|[\p{L}\p{M}]+|[.,;:!?\u0964]/gu;
const SIGN = /^[.,;:!?\u0964]$/;

const FRACTIONS: Record<string, string> = { '½': ' 1/2', '¼': ' 1/4', '¾': ' 3/4' };

function pieces(text: string): string[] {
  return (
    plain(text.toLowerCase())
      .replace(/[\u0966-\u096f]/g, (d) => String(d.charCodeAt(0) - 0x0966))
      .replace(/[\u0be6-\u0bef]/g, (d) => String(d.charCodeAt(0) - 0x0be6))
      // "2 1/2" and "2½" are 2.5.
      .replace(/[½¼¾]/g, (sign) => FRACTIONS[sign]!)
      .replace(/(?:(\d+)\s+)?\b([13])\/([24])\b/g, (_all, whole: string | undefined, a: string, b: string) => String(Number(whole ?? 0) + Number(a) / Number(b)))
      .replace(/₹/g, ' rupees ')
      .replace(/%/g, ' percent ')
      .replace(/\bg[.\s]*s[.\s]*t\b|जी[.\s]*एस[.\s]*टी|ஜி[.\s]*எஸ்[.\s]*டி/g, ' gst ')
      .replace(/\band (?:a )?half\b/g, ` ${AND_A_HALF} `)
      .match(PIECES) ?? []
  );
}

const valueOf = (piece: string | undefined): Value | undefined =>
  piece === undefined ? undefined : /^\d/.test(piece) ? { value: Number(piece.replace(/,/g, '')), room: 1 } : VALUES.get(piece);

/** A number that is being put together. `unit`: the last word that multiplied ("hundred" in "two hundred and five"). */
type Sum = { total: number; part: number; unit: number; room: number; unsure: boolean };

export function readHeard(text: string): Heard {
  const all = pieces(text);
  const heard: Heard = { numbers: [], words: [] };
  let sum: Sum | null = null;
  let more = 0;
  const end = () => {
    if (sum) heard.numbers.push({ value: Math.round((sum.total + sum.part) * 1_000) / 1_000, ...(sum.unsure ? { unsure: true } : {}) });
    sum = null;
  };
  const add = (now: Sum | null, { value, room }: Value, unsure = false): Sum => {
    if (now && value < now.room) return { ...now, part: now.part + value, room, unsure: false };
    end();
    return { total: 0, part: value, unit: 0, room, unsure };
  };
  for (let at = 0; at < all.length; at += 1) {
    const piece = all[at]!;
    // `end` empties it too, which the type check cannot see.
    const now = sum as Sum | null;
    const next = valueOf(all[at + 1]);
    const value = valueOf(piece);
    const times = MULTIPLIERS.get(piece);
    if (times) {
      const before: Sum = now ?? { total: 0, part: 0, unit: 0, room: 0, unsure: false };
      // "one hundred fifty thousand" multiplies all of it, "one lakh sixteen thousand" only the sixteen.
      const total: number = before.unit && times > before.unit ? (before.total + before.part) * times : before.total + (before.part || 1) * times;
      sum = { total, part: 0, unit: times, room: times, unsure: false };
    } else if (value) {
      sum = add(now, { value: value.value + more, room: value.room }, UNSURE.has(piece));
      more = 0;
    } else if (piece === HALF_MORE && next) {
      more = 0.5;
    } else if (piece === AND_A_HALF) {
      sum = now ? { ...now, part: now.part + 0.5, room: 1, unsure: false } : add(now, { value: 0.5, room: 1 });
    } else if (POINT.has(piece) && now && next) {
      sum = { ...now, part: now.part + next.value / 10 ** String(next.value).length, room: 1, unsure: false };
      at += 1;
    } else if (!(piece === 'and' && now?.unit && next && next.value < now.room)) {
      end();
      if (!SIGN.test(piece)) heard.words.push(SAME_WORD.get(piece) ?? piece);
    }
  }
  end();
  return heard;
}

/** "twelve fifty" for 1,250 and "two fifty" for 250: heard right, and written as two numbers. */
const saidInTwo = (a: number, b: number) => (Number.isInteger(a) && a >= 1 && a <= 99 && Number.isInteger(b) && b >= 10 && b <= 99 ? a * 100 + b : null);

/** How many of the wanted numbers were heard, in the order they were said, and how many were heard that nobody said. */
export function fitNumbers(wanted: readonly number[], heard: readonly HeardNumber[]): { right: number; madeUp: number } {
  type Fit = { right: number; madeUp: number };
  const better = (a: Fit, b: Fit) => (b.right > a.right || (b.right === a.right && b.madeUp < a.madeUp) ? b : a);
  // fits[w][h]: the best for what is left from wanted number w and heard number h on.
  const fits: Fit[][] = Array.from({ length: wanted.length + 1 }, () => []);
  for (let w = wanted.length; w >= 0; w -= 1) {
    for (let h = heard.length; h >= 0; h -= 1) {
      const options: Fit[] = [];
      if (h < heard.length) {
        const rest = fits[w]![h + 1]!;
        options.push({ right: rest.right, madeUp: rest.madeUp + (heard[h]!.unsure ? 0 : 1) });
      }
      if (w < wanted.length) {
        options.push(fits[w + 1]![h]!);
        const same = (value: number | null) => value !== null && Math.abs(value - wanted[w]!) < 1e-6;
        if (h < heard.length && same(heard[h]!.value)) options.push({ ...fits[w + 1]![h + 1]!, right: fits[w + 1]![h + 1]!.right + 1 });
        if (h + 1 < heard.length && same(saidInTwo(heard[h]!.value, heard[h + 1]!.value))) options.push({ ...fits[w + 1]![h + 2]!, right: fits[w + 1]![h + 2]!.right + 1 });
      }
      fits[w]![h] = options.length ? options.reduce(better) : { right: 0, madeUp: 0 };
    }
  }
  return fits[0]![0]!;
}
