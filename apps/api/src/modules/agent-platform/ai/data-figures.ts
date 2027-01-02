/**
 * The figures of a reply that are about the business: stock, money, how many orders. "2 left" and "₹750" are; the 2 in "2. Open Products",
 * a date, a document's number and a figure in a question are not. They are compared with what the model was given and looked up, so that an
 * invented one is seen however small it is.
 */

const OTHER_DIGITS: ReadonlyArray<[RegExp, number]> = [[/[\u0966-\u096F]/g, 0x0966], [/[\u0BE6-\u0BEF]/g, 0x0be6]];
/** In ordinary digits, with "Rs500" and "x5" as an amount and a number. */
const plainDigits = (text: string): string =>
  OTHER_DIGITS.reduce((out, [digits, zero]) => out.replace(digits, (d) => String(d.charCodeAt(0) - zero)), text)
    .replace(/\brs\.?\s*(?=\d)/gi, '₹')
    .replace(/(?<!\p{L})x(?=\d)/giu, ' ');

const MONTH = String.raw`(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|जनवरी|फ़?रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्टूबर|नवंबर|दिसंबर|ஜனவரி|பிப்ரவரி|மார்ச்|ஏப்ரல்|மே(?![\p{L}\p{M}])|ஜூன்|ஜூலை|ஆகஸ்ட்|செப்டம்ப|அக்டோப|நவம்ப|டிசம்ப)`;
/** Numbers that say no amount: dates, years, times, telephone numbers, "#7", INV-0042 and the numbering of a list. */
const NO_AMOUNT: RegExp[] = [
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}[./]\d{1,2}[./]\d{2,4}\b/g,
  new RegExp(String.raw`(?<!\d)\d{1,2}(?:st|nd|rd|th)?\s*(?:of\s+)?${MONTH}(?![a-z])`, 'giu'),
  new RegExp(String.raw`(?<![\p{L}])${MONTH}\.?\s*\d{1,2}(?:st|nd|rd|th)?(?![\d,.]*\d)(?!\s*(?:pcs|kg|left|orders?))`, 'giu'),
  /(?<![\d,.])(?:19|20)\d{2}(?![\d,]|\.\d)/g,
  /(?<!\d)\d{1,2}(?::\d{2})?\s*(?:[ap]\.?m\b\.?|baje\b|बजे|மணி)/giu,
  /#\s?\d+/g,
  /(?<![₹\d,.])\+?\d{10,}(?![\d,]*\d)/g,
  /(?<![\p{L}\d])(?:[\p{Lu}]{2,}[-/]?|(?:PO|SO|GR|GI|INV|DN|CN|SB|RCPT|QT)\s)\d[\w/-]*/gu,
  /^\s*\d{1,2}[.)]\s/gm,
];
const withoutDates = (text: string): string => NO_AMOUNT.reduce((out, pattern) => out.replace(pattern, ' '), plainDigits(text));

/** What stands behind an amount: "2 left", "40 pcs", "5 bache", "४ बचे", "12 இருக்கு". */
const IS_BEHIND = new RegExp(
  String.raw`^[*_]*\s*(?:(?:more|still|yet|aur|और|इन)\s+)?(?:` +
    // "7 blue pens left", "7 பேனா இருக்கு".
    String.raw`(?:\p{L}[\p{L}\p{M}]*\s+){1,3}(?:(?:left|in\s+stock|overdue|sold|bach[aei]|ba+k[iy])\b|बच|बाक़?ी|இருக்|பாக்கி|விற்)|` +
    String.raw`(?:left|remain\w*|in\s+(?:your\s+|the\s+|our\s+)?(?:stock|hand)|available|pcs?|pieces?|nos|units?|kgs?|grams?|gms?|ltrs?|lit(?:re|er)s?|boxe?s?|bags?|bottles?|packets?|pkts?|dozen|orders?|invoices?|bills?|sales|sold|customers?|suppliers?|products?|items?|needed|short|low|overdue|due|days?\s+(?:late|overdue|old)|lakhs?|crores?|thousand|hazaa?r|rupees|rs)\b` +
    String.raw`|k\b|(?:bach[aei]|ba+k[iy]|baqi|bik[aei]|chahiye|hain?|pad[aei]|irukk?\w*|iruku\w*|meedhi|baakki|venum|vitt?h?\w*u)\b` +
    String.raw`|बच|बाक़?ी|बिक|चाहिए|है|हैं|पीस|किलो|बोरी|ऑर्डर|बिल|ग्राहक|लाख|करोड़|हज़ार|हजार|रुपय|இருக்|உள்ள|மீதி|பாக்கி|விற்|தேவை|வேண்டும்|பீஸ்|கிலோ|மூட்டை|பை|பெட்டி|பில்|ஆர்டர்|லட்ச|கோடி|ஆயிர|ரூபாய்)`,
  'iu',
);
/** What stands before one: "minimum 20", "stock: 40", "சராசரி". */
const IS_BEFORE =
  /(?:(?<![\p{L}])(?:stock|minimum|maximum|min|max|only|qty|quantity|total|sales|orders|dues?|owes?|low|kam|sirf|kul|baaki|baki)|न्यूनतम|कम|स्टॉक|सिर्फ़?|केवल|कुल|बाकी|குறைந்தபட்சம்|குறைந்தது|மட்டும்|ஸ்டாக்|இருப்பு|மொத்தம்|பாக்கி)\s*(?:is|of|hai|ka|की|का|है)?\s*[:=–—-]?\s*[*_]*$/iu;
/** "Blue Pen: 2", "Blue Pen - 2,": a name and its figure. */
const AFTER_NAME = /\p{L}[\p{L}\p{M}\d ()*_]*\s*(?::|[–—-])\s*[*_]*$/u;
const ENDS_THERE = /^[*_]*\s*(?:$|[,.;)|])/u;
const MONEY = /(?:₹|\brs\.?|\binr)\s*[*_]*$/iu;

/** "1 kg is 1,000 g", "a gross is 144": true of every shop, and not looked up anywhere. */
const CONVERTS = new RegExp(
  String.raw`(?<![\d.,\p{L}])(?:1|one|ek|an?|oru|एक|ஒரு)\s+(?:(?:kg|kilo(?:gram)?|quintal|ton(?:ne)?|dozen|darjan|gross|lit(?:re|er)|ltr|met(?:re|er)|foot|inch|lakh|crore|किलो|क्विंटल|दर्जन|ग्रोस|लीटर|लाख)` +
    String.raw`\s*(?:=|(?:is|has|means|equals|mein|me)\b|में|का)|(?:கிலோ|குவிண்டால்|டஜன|லிட்டர)[\p{L}\p{M}]*)(?![^.\n]*(?:\b(?:left|low|short|due|stock|bach[aei])\b|बचे|இருக்))[^.\n]{0,30}\d`,
  'iu',
);
/** The text without the sentences that only say how units go into each other. */
export const withoutConversions = (text: string): string => text.split(/(?<=[.!?।])\s+|\n/).filter((sentence) => !CONVERTS.test(plainDigits(sentence))).join('\n');

/** Sentences that state nothing about the business: a question, an example, a limit, or where to tap. */
const STATES_NOTHING = /[?？]\s*[*_)"”]*$|\b(?:for example|e\.g\.|for instance|such as|up to|at most|at a time|maximum of|step)\b|\bjaise\b|जैसे|उदाहरण|உதாரண|எடுத்துக்காட்டு|→|\b(?:tap|click|press|type)\b|\b(?:suppose|if\s+you\s+\w+\s+\d)|\bagar\s+(?:aap\s+)?(?:roz\s+)?\d|मान\s+ली/iu;

/** `slack`: how far the real figure may be from it, as it is written: 5,000 for "1.2 lakh", a tenth for "about 50". */
export type DataFigure = { value: number; line: number; slack: number };

const TIMES: ReadonlyArray<[RegExp, number]> = [
  [/^[*_]*(?:k\b|\s*(?:thousand\b|hazaa?r\b|हज़ार|हजार|ஆயிர))/iu, 1_000],
  [/^[*_]*\s*(?:lakhs?\b|लाख|லட்ச)/iu, 100_000],
  [/^[*_]*\s*(?:crores?\b|करोड़|கோடி)/iu, 10_000_000],
];
const ABOUT = /(?:~|≈|\b(?:about|around|roughly|nearly|almost|approx(?:imately|\.)?|over|under|more\s+than|less\s+than|lagbhag|takr[ie]ban|kareeb|karib)|लगभग|करीब|क़रीब|तकरीबन|சுமார்|ஏறக்குறைய|கிட்டத்தட்ட)\s*(?:₹|rs\.?)?\s*[*_]*$/iu;
/** "₹1.2 lakh" and "84k", for a check that reads the digits alone. */
export const withoutRoundSums = (text: string): string => plainDigits(text).replace(/₹?\s*\d+(?:\.\d+)?(?:k\b|\s*(?:lakhs?\b|crores?\b|thousand\b|hazaa?r\b|लाख|करोड़|हज़ार|हजार|லட்ச|கோடி|ஆயிர))/giu, ' ');

export function dataFigures(reply: string): DataFigure[] {
  const found: DataFigure[] = [];
  withoutDates(reply)
    .split('\n')
    .forEach((row, line) => {
      for (const sentence of row.split(/(?<=[!?।])\s+|(?<=\.)(?<!\brs\.)\s+/i)) {
        if (STATES_NOTHING.test(sentence.trim()) || CONVERTS.test(sentence)) continue;
        for (const match of sentence.matchAll(/(?<![\d.,\p{L}])(\d+(?:,\d+)*(?:\.\d+)?)(?!\d)/gu)) {
          const before = sentence.slice(0, match.index);
          const behind = sentence.slice(match.index + match[0].length);
          if (/^\s*%/.test(behind)) continue;
          if (!MONEY.test(before) && !IS_BEHIND.test(behind) && !IS_BEFORE.test(before) && !(AFTER_NAME.test(before) && ENDS_THERE.test(behind))) continue;
          const written = match[1]!.replace(/,/g, '');
          const times = TIMES.find(([pattern]) => pattern.test(behind))?.[1] ?? 1;
          const value = Number(written) * times;
          const step = times > 1 ? (times / 10 ** (written.split('.')[1]?.length ?? 0)) / 2 : 0;
          found.push({ value, line, slack: Math.max(step, ABOUT.test(before) ? value / 10 : 0) });
        }
      }
    });
  return found;
}

/** Numbers said in words, as shopkeepers say them. */
const WORDS: Readonly<Record<string, number>> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, lakh: 100_000,
  ek: 1, dedh: 1.5, dhai: 2.5, teen: 3, char: 4, chaar: 4, paanch: 5, panch: 5, chhe: 6, saat: 7, aath: 8, nau: 9, das: 10, bees: 20, tees: 30, chalis: 40, pachaas: 50, pachas: 50, saath: 60, sattar: 70, assi: 80, nabbe: 90, sau: 100, hazaar: 1000, hazar: 1000,
  onnu: 1, rendu: 2, moonu: 3, naalu: 4, anju: 5, aaru: 6, ezhu: 7, ettu: 8, pathu: 10, irubadhu: 20, aimbadhu: 50, nooru: 100,
  एक: 1, डेढ़: 1.5, ढाई: 2.5, दो: 2, तीन: 3, चार: 4, पांच: 5, पाँच: 5, छह: 6, सात: 7, आठ: 8, नौ: 9, दस: 10, बीस: 20, तीस: 30, चालीस: 40, पचास: 50, सौ: 100, हज़ार: 1000, हजार: 1000, लाख: 100_000,
  ஒன்று: 1, ஒரு: 1, இரண்டு: 2, ரெண்டு: 2, மூன்று: 3, மூணு: 3, நான்கு: 4, நாலு: 4, ஐந்து: 5, அஞ்சு: 5, ஆறு: 6, ஏழு: 7, எட்டு: 8, ஒன்பது: 9, பத்து: 10, இருபது: 20, ஐம்பது: 50, நூறு: 100,
};

/** "do" is two in "do pen mangwao", and no number in "how do I" or "what do we owe". */
const TWO = /(?<!\b(?:how|what|who|where|why|when|can|could|to|you|i|we|they|not|please|kar|de|bata)\s)\bdo\b(?!\s+(?:not|you|i|we|it|this|that|they)\b)/i;

const ID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi;
/** Every number that stands in a text. The digits of a code, a document's number or an id are none. */
export const numbersIn = (text: string): number[] =>
  [...plainDigits(text).replace(ID, ' ').matchAll(/(?<![\p{L}\d.])(?<![\p{L}\p{N}]-)\d+(?:,\d+)*(?:\.\d+)?/gu)].map(([one]) => Number(one.replace(/,/g, '')));

/** Numbers said in several words: "five hundred", "do sau pachaas", "2 lakh". */
function saidTogether(message: string): number[] {
  const made: number[] = [];
  let whole = 0;
  let part = 0;
  let length = 0;
  const end = () => {
    if (length > 1) made.push(whole + part);
    whole = part = length = 0;
  };
  for (const [token] of plainDigits(message.toLowerCase()).replace(/\bdo(?=\s+(?:sau|hazaa?r|lakh)\b)/g, 'two').matchAll(/\d+(?:,\d+)*(?:\.\d+)?|\p{L}[\p{L}\p{M}]*/gu)) {
    const number = /^\d/.test(token) ? Number(token.replace(/,/g, '')) : Object.hasOwn(WORDS, token) ? WORDS[token]! : null;
    if (number === null) {
      if (token !== 'and' && token !== 'aur') end();
      continue;
    }
    const isWord = /^\p{L}/u.test(token);
    const isTimes = isWord && number >= 100;
    // "10 12": two numbers, not one. "Twenty five" is one.
    if (!isTimes && part % 100 !== 0 && !(isWord && number < 10 && part % 10 === 0 && part % 100 >= 20)) end();
    if (number === 100 && isTimes) part = (part || 1) * 100;
    else if (isTimes) [whole, part] = [whole + (part || 1) * number, 0];
    else part += number;
    length += 1;
  }
  end();
  return made;
}

/** "2 dozen", "ek darjan", "a gross": how many that is. */
const DOZENS = /(?:(\d+|\p{L}[\p{L}\p{M}]*)\s+)?(dozen|darjan|दर्जन|டஜன்|gross)/giu;
const dozensIn = (message: string): number[] =>
  [...plainDigits(message.toLowerCase()).matchAll(DOZENS)].map(([, many, of]) => (many && /^\d/.test(many) ? Number(many) : many === 'do' ? 2 : many && Object.hasOwn(WORDS, many) ? WORDS[many]! : 1) * (of === 'gross' ? 144 : 12));

/** The numbers a person said, also in words. */
export function numbersSaid(message: string): number[] {
  const words = (message.toLowerCase().match(/\p{L}[\p{L}\p{M}]*/gu) ?? []).flatMap((word) => (Object.hasOwn(WORDS, word) ? [WORDS[word]!] : []));
  return [...numbersIn(message), ...words, ...saidTogether(message), ...dozensIn(message), ...(TWO.test(message) ? [2] : [])];
}

/** A number, or a text that is one ("52000.00"). */
const cellNumber = (one: unknown): number | null => (typeof one === 'number' ? one : typeof one === 'string' && /^\s*-?\d+(?:\.\d+)?\s*$/.test(one) ? Number(one) : null);

/** The numbers of a tool's answer, with what stands in it without being written down: how long its lists are, and the sum of each column. */
export function numbersReturned(content: string): number[] {
  const made: number[] = [];
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value)) {
      // Any part of a list can be counted: "3 of them are overdue".
      made.push(...Array.from({ length: Math.min(value.length, 100) }, (_, i) => i + 1));
      const sums = new Map<string, number>();
      for (const row of value) {
        if (!row || typeof row !== 'object') continue;
        for (const [key, one] of Object.entries(row)) {
          const number = cellNumber(one);
          if (number !== null) sums.set(key, (sums.get(key) ?? 0) + number);
        }
      }
      made.push(...[...sums.values()].map((sum) => Math.round(sum * 100) / 100));
    }
    Object.values(value).forEach(walk);
  };
  try {
    walk(JSON.parse(content));
  } catch {
    // Cut short, or words: its numbers are taken as they stand.
  }
  return [...numbersIn(content), ...made];
}

const MOST_ROWS = 62;
const DAY_MS = 86_400_000;
/**
 * What an answer may rightly say of a tool's rows beside their sums: the sum of some rows together (a week, those of one customer, any of
 * a short list), how many days ago a date was, and 0 where a list came back empty.
 */
export function partsOf(content: string, today?: string): number[] {
  const made = new Set<number>();
  const add = (sum: number) => void made.add(Math.round(sum * 100) / 100);
  const dates = content.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? [];
  if (today) for (const date of dates) add(Math.abs(Date.parse(today) - Date.parse(date)) / DAY_MS);
  const ofRows = (rows: ReadonlyArray<Record<string, unknown>>): void => {
    for (const column of new Set(rows.flatMap((row) => Object.keys(row)))) {
      const numbers = rows.map((row) => cellNumber(row[column]) ?? 0);
      const filled = numbers.filter((one) => one !== 0);
      if (!filled.length) continue;
      if (filled.length <= 10) {
        // Any of them together.
        let sums = [0];
        for (const one of filled) {
          const more = sums.map((sum) => sum + one);
          more.forEach(add);
          sums = [...sums, ...more];
        }
      } else if (rows.length <= MOST_ROWS) {
        // Any that stand next to each other.
        for (let from = 0; from < numbers.length; from += 1) {
          let sum = 0;
          for (const one of numbers.slice(from)) {
            sum += one;
            if (one !== 0) add(sum);
          }
        }
      }
      for (const by of Object.keys(rows[0]!)) {
        const groups = new Map<string, number>();
        rows.forEach((row, at) => {
          const group = row[by];
          if (typeof group === 'string') groups.set(group, (groups.get(group) ?? 0) + numbers[at]!);
        });
        if (groups.size < rows.length) for (const sum of groups.values()) add(sum);
      }
    }
  };
  const walk = (value: unknown): void => {
    if (!value || typeof value !== 'object') return;
    if (Array.isArray(value) && !value.length) add(0);
    else if (Array.isArray(value)) ofRows(value.filter((row) => row && typeof row === 'object' && !Array.isArray(row)) as Array<Record<string, unknown>>);
    Object.values(value).forEach(walk);
  };
  try {
    walk(JSON.parse(content));
  } catch {
    // Cut short, or words.
  }
  return [...made];
}

/** As it was given, or that figure rounded: 148.5 to 149, 148250 to "₹1.48 lakh". `slack`: see DataFigure. */
export const isKnown = (value: number, known: ReadonlySet<number>, slack = 0): boolean =>
  known.has(value) || [...known].some((one) => (slack > 0 && one !== 0 && Math.abs(one - value) <= slack) || (!Number.isInteger(one) && Math.round(one) === value) || (value >= 1_000 && value % 100 === 0 && Math.abs(one - value) <= value * 0.01));

/** The same for the many sums that `partsOf` finds, where "within a hundredth" would fit nearly any figure: to the hundred or thousand it is written in. */
export function isPartOf(value: number, parts: ReadonlySet<number>, slack = 0): boolean {
  const written = value >= 10_000 && value % 1_000 === 0 ? 500 : value >= 1_000 && value % 100 === 0 ? 50 : 0;
  const near = Math.min(Math.max(written, slack), value * 0.05);
  return parts.has(value) || [...parts].some((one) => one !== 0 && ((near > 0 && Math.abs(one - value) <= near) || (!Number.isInteger(one) && Math.round(one) === value)));
}

const MOST_WORKED_WITH = 80;

const DAYS = [7, 28, 29, 30, 31];
/** Whether it is a plain sum, difference, product or share of two of the figures, all of them together, dozens of one, or one spread over a week or month. */
export function isWorkedOut(value: number, known: ReadonlySet<number>, perDay = value >= 100): boolean {
  // Nothing is made of two figures that differ; "0 left" has to stand there.
  if (value === 0) return false;
  const all = [...known].filter((one) => one !== 0).slice(0, MOST_WORKED_WITH);
  const is = (made: number) => Math.abs(made - value) < 0.01 || (Number.isInteger(value) && value >= 100 && Math.abs(made - value) < 1);
  if (all.length > 1 && is(all.reduce((sum, one) => sum + one, 0))) return true;
  return all.some((one, at) => is(one * 12) || (perDay && DAYS.some((days) => is(one / days))) || all.slice(at + 1).some((other) => is(one + other) || is(Math.abs(one - other)) || is(one * other) || is(one / other) || is(other / one)));
}

/** The person wants something worked out from what stands in the chat, or brings a number of their own to it. */
const WANTS_SUM = /\b(?:total|sum|together|altogether|add|plus|minus|less|difference|dozen|gross|half|double|average|avg|ausat|per\s+(?:day|order|customer|bill|month)|margin|profit|munaa?fa|fa+y?da|short|more|needed|require[ds]?|reach|chahiye|jod\w*|mila\s*k[ae]r?|kul|darjan|motham)\b|कुल|जोड़|मिलाकर|दर्जन|चाहिए|औसत|मुनाफ|फ़?ायदा|मार्जिन|மொத்த|கூட்டி|டஜன்|சேர்த்து|வேண்டும்|வேணும்|சராசரி|லாப/iu;
export const wantsSum = (message: string): boolean => WANTS_SUM.test(message) || numbersSaid(message).length > 0;
