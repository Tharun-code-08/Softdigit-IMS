/**
 * What the tests of the look and the words look for in a source: read-aloud, sizes, colours, plain-words and one-formatter. Each
 * answers how often it is there. Never imported by the app.
 */
import { spacing } from '@/theme/spacing';
import { attributesOf, tagsOf, textsOf, withoutComments, type Tag } from './source-files';

const times = (source: string, pattern: RegExp) => [...source.matchAll(pattern)].length;

// Read aloud

const tapped = (source: string): Tag[] => ['Pressable', 'TouchableOpacity', 'TouchableHighlight', 'TouchableWithoutFeedback'].flatMap((name) => tagsOf(source, name));
const hasOne = (attributes: ReadonlyMap<string, string>, names: readonly string[]) => names.some((name) => attributes.has(name));

/** Something to tap of which a screen reader does not say what it is. */
export const withoutRole = (source: string): number => tapped(source).filter(({ tag }) => !hasOne(attributesOf(tag), ['accessibilityRole', 'role', '...'])).length;

/** Something to tap that shows an icon and no word, and has no name either. */
export const withoutWords = (source: string): number =>
  tapped(source).filter(({ tag, inside }) => {
    if (!/<Ionicons\b/.test(inside) || hasOne(attributesOf(tag), ['accessibilityLabel', 'aria-label', '...'])) return false;
    const rest = ['Ionicons', 'View'].flatMap((name) => tagsOf(inside, name)).reduce((left, icon) => left.replace(icon.tag, ''), inside);
    // Another piece, or something that is drawn further up: `{words}`.
    return !/<[A-Z]|\{\s*[a-z]\w*\s*\}/.test(rest);
  }).length;

/** A field or a switch without a name. A hint is none, although `Input` says it where it has nothing else: it can be an example, such as "0.00". */
export const withoutName = (source: string): number =>
  ['TextInput', 'Switch', 'Input'].flatMap((name) => tagsOf(source, name)).filter(({ tag }) => !hasOne(attributesOf(tag), ['label', 'accessibilityLabel', '...'])).length;

/** A picture that neither says what it shows nor is left out by the reader. */
export const silentPictures = (source: string): number =>
  ['Image', 'ImageBackground'].flatMap((name) => tagsOf(source, name)).filter(({ tag }) => !hasOne(attributesOf(tag), ['accessibilityLabel', 'alt', 'accessible', 'importantForAccessibility', '...'])).length;

// Sizes

const LEAST_TEXT = 12;
const sizesIn = (source: string) => [...withoutComments(source).matchAll(/\bfontSize(?:: *|=\{)([\d.]+)/g)].map(([, size]) => Number(size));
export const smallTexts = (source: string): number => sizesIn(source).filter((size) => size < LEAST_TEXT).length;
/** A size that does not come from the theme. Those that are too small are counted above. */
export const typedSizes = (source: string): number => sizesIn(source).filter((size) => size >= LEAST_TEXT).length;

/** A text on one line, which large text cuts off. One that shrinks until it fits is not. */
export const cutTexts = (source: string): number =>
  tagsOf(source, 'Text').filter(({ tag }) => {
    const attributes = attributesOf(tag);
    return attributes.get('numberOfLines') === '1' && !attributes.has('adjustsFontSizeToFit');
  }).length;

const LEAST_TAP = 48;
/** What `const BESIDE = 6` or `{ top: 8, bottom: 24 }` is given in this source. */
const constantOf = (source: string, name: string): string | undefined => new RegExp(`\\bconst ${name}(?::[^=]+)? = (\\{[^}]*\\}|[\\d.]+)`).exec(source)?.[1];
function lengthOf(source: string, written: string | undefined): number {
  const text = written?.trim() ?? '';
  const step = /^spacing(?:\.(\w+)|\['(\w+)'\])$/.exec(text);
  if (step) return spacing[(step[1] ?? step[2]) as keyof typeof spacing] ?? 0;
  return Number(/^[A-Z_]+$/.test(text) ? constantOf(source, text) : text) || 0;
}
/** How much its `hitSlop` adds to the height. */
function besideOf(source: string, slop: string | undefined): number {
  const given = slop && /^[A-Z_]+$/.test(slop) ? constantOf(source, slop) : slop;
  if (!given?.startsWith('{')) return 2 * lengthOf(source, given);
  return ['top', 'bottom'].reduce((sum, side) => sum + lengthOf(source, new RegExp(`\\b${side}: *([^,}]+)`).exec(given)?.[1]), 0);
}
/** The lowest height that its styles name, or null where they name none: then only a phone shows how high it is. */
function heightOf(source: string, style: string | undefined): number | null {
  const heights = [...(style ?? '').matchAll(/\bstyles\.(\w+)/g)].flatMap(([, name]) => {
    const block = new RegExp(`\\n\\s*${name}: (\\{[^}]*\\})`).exec(source)?.[1] ?? '';
    return lengthOf(source, /\b(?:minHeight|height): *([^,}]+)/.exec(block)?.[1]) || [];
  });
  return heights.length > 0 ? Math.min(...heights) : null;
}
/** Something to tap that is lower than 48, with what it takes above and below itself. */
export const lowToTap = (source: string): number =>
  tapped(source).filter(({ tag }) => {
    const attributes = attributesOf(tag);
    const height = heightOf(source, attributes.get('style'));
    return height !== null && height + besideOf(source, attributes.get('hitSlop')) < LEAST_TAP;
  }).length;

// Colours

/** A colour that does not come from the theme. */
export const ownColours = (source: string): number => times(withoutComments(source), /#(?:[0-9a-f]{8}|[0-9a-f]{6}|[0-9a-f]{3,4})\b(?![\w-])|\brgba?\(/gi);
/** The red of a filled button as the colour of a text. */
export const solidRedTexts = (source: string): number => times(source, /(?<![A-Za-z])color(?:: *|=\{)colors\.dangerSolid\b/g);

/** How well one colour stands out from another, from 1 to 21, as the rules for the web measure it (WCAG 2). */
export function contrast(one: string, other: string): number {
  const light = (colour: string) => {
    const [red, green, blue] = [1, 3, 5].map((at) => parseInt(colour.slice(at, at + 2), 16) / 255).map((part) => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4));
    return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
  };
  const [dark, bright] = [light(one), light(other)].sort((a, b) => a - b);
  return (bright + 0.05) / (dark + 0.05);
}

// Words

/** The words that have another one in this app. */
const GOES: readonly RegExp[] = [
  /\bplants?\b/i, // Shop
  /\bwarehouses?\b/i, // Shop
  /(?<!\bApp |\bPlay )\bstores?\b(?! (?:closing|day)\b)/i, // Shop
  /\b(?:locations?|storage places?)\b/i, // Shop, or Storage area
  /\binward\b|\bGRs?\b|\bfull receipt\b/i, // Goods receipt
  /\bGIs?\b|\bissue details\b/i, // Goods issue
  /\bstock ?takes?\b/i, // Stock count
  /(?<!\btax |\be-|\bsupplier[’']s )\binvoices?\b/i, // Bill
  /\bcustomer orders?\b/i, // Sales order
  /\bdeliveries\b/i, // Delivery notes
  /\breturn items\b/i, // Supplier return
  /\baging\b/i, // Ageing
  /\bnew PO\b/, // New purchase order
  /\bF\.?O\.?B\b/, // Delivery terms
  /\bsave as draft\b/i, // Save draft
  /\bsync status\b/i, // Not sent yet
  /\blow stock alerts?\b/i, // Low stock, Alerts
  /\blines?\b(?! (?:category|description)\b|[:-])/i, // Item, in a document. The field is called "Line category", and a name in the code is followed by a colon.
  /\b(?:failed|errors?|invalid|please|access denied)\b/i, // "Could not …", "Your role can't …"
];
export const oldWords = (texts: readonly string[]): number => texts.filter((text) => GOES.some((word) => word.test(text))).length;

/** "Gross Amount": every word with a capital. GST and PO are written like that anyway. */
const TITLE_CASE = /^[A-Z][a-z]+(?: [A-Z][A-Za-z]*)* [A-Z][a-z]+(?: [A-Z][A-Za-z]*)*[:.*]?$/;
export const titleCases = (texts: readonly string[]): number => texts.filter((text) => TITLE_CASE.test(text)).length;

/** What is read in a source, without what is named there as no word for a person. */
export const saidIn = (source: string, unsaid: readonly string[] = []): string[] => textsOf(source).filter((text) => !unsaid.includes(text));

// One way to write a date and an amount

export const ownFormats = (source: string): number => times(withoutComments(source), /\btoLocale(?:String|DateString|TimeString)\(|\bIntl\./g);
/** A moment that is written as the day of a document: the first ten letters are the day in London. */
export const momentsAsDays = (source: string): number => times(withoutComments(source), /\b(?:formatDate|dayText)\([\w.?]*(?:At|Upto)\)/g);
