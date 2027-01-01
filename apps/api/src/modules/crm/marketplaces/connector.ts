import { typedEmail, typedPhone, typedText } from '../forms/form-content';

/**
 * What a marketplace has to bring so that its enquiries become leads (#1174). It turns what arrives, or what it fetches,
 * into `Enquiry`; everything after that is the same for all of them. A new one is a file beside this one and a line in
 * `registry.ts`.
 */
export type Enquiry = {
  /** The marketplace's own number for it. None: a mark is made of what it says. */
  id: string | null;
  /** When the person asked, if the marketplace says so to the minute. */
  at: Date | null;
  name: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  /** What they asked for, and the marketplace's group of products, which rules and reports can use. */
  product: string | null;
  category: string | null;
  message: string | null;
  /** Everything else that helps whoever calls back. Shown beside the lead. */
  more: { question: string; answer: string }[];
};

export type Row = Record<string, unknown>;
export type Answer = { status: number; text: string };
/** Asks a marketplace. Each connector names its own fixed address: none is ever typed by a shop. */
export type Ask = (address: string, query: Record<string, string>) => Promise<Answer>;
export type Keys = Record<string, string>;
export type Read = {
  enquiries: Enquiry[];
  /** Said to the shop when something came that could not be read. */
  problem?: string;
};

export type Connector = {
  key: string;
  name: string;
  /** Reads what the marketplace sends to our address. Without it there is no address. */
  receive?: (body: Row, query: Row) => Read;
  /** What it wants to hear when an enquiry has arrived. */
  received?: string;
  fetch?: {
    /** What the shop enters, and what it looks like. */
    keys: { name: string; label: string; pattern: RegExp }[];
    everyMinutes: number;
    /** Each fetch goes back this much before the last one, for what was listed late. The same one twice is taken once. */
    overlapMinutes: number;
    /** Everything between the two moments. Throws a `MarketplaceRefusal` when it cannot be had now. */
    read: (ask: Ask, keys: Keys, from: Date, to: Date) => Promise<Enquiry[]>;
  };
};

/** KEY: it does not take the keys. WAIT: we asked too often. DOWN: no answer, or a fault of its own. ODD: an answer nobody can read. */
export type Refusal = 'KEY' | 'WAIT' | 'DOWN' | 'ODD';
/** Carries no word of the marketplace and no address: the keys stand in the address. */
export class MarketplaceRefusal extends Error {
  constructor(readonly why: Refusal) {
    super(why);
  }
}

export const inWords = (name: string, why: Refusal): string =>
  ({
    KEY: `${name} did not accept your key. Fetching has stopped. Get a new key from ${name} and enter it here.`,
    WAIT: `${name} asked us to wait. We try again by ourselves.`,
    DOWN: `${name} did not answer. We try again by ourselves.`,
    ODD: `${name} sent an answer we could not read. We try again by ourselves. Ask SoftDigit to look if this stays.`,
  })[why];

/** The records that can be read. When there are some and not one can be, the format is not what we think: the shop has to hear of it. */
export function readable(rows: Row[], read: (row: Row) => Enquiry | null): Enquiry[] {
  const enquiries = rows.flatMap((row) => read(row) ?? []);
  if (rows.length > 0 && enquiries.length === 0) throw new MarketplaceRefusal('ODD');
  return enquiries;
}

// ── reading what strangers' systems send ────────────────────────────────────

export const isRow = (value: unknown): value is Row => typeof value === 'object' && value !== null && !Array.isArray(value);

export function asJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

const ENTITY: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'", apos: "'", nbsp: ' ' };
/** A value as one piece of plain text: messages come with tags and entities of a web page in them. */
export function plain(value: unknown, most: number): string | null {
  // Numbers too: an id or a phone number may come without quotes.
  const text = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  if (typeof text !== 'string') return null;
  let bare = text.slice(0, 20_000).replace(/<br\s*\/?>|<\/p>/gi, '\n');
  // Again, because a tag inside a tag leaves one behind. Not without end: strangers write this.
  for (let round = 0; round < 10 && /<\/?[a-z]/i.test(bare); round += 1) bare = bare.replace(/<\/?[a-z][^<>]*>/gi, '');
  const words = bare
    .replace(/&(#39|[a-z]+);/gi, (whole, name: string) => ENTITY[name.toLowerCase()] ?? whole)
    .replace(/[ \t]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n');
  return typedText(words, most);
}

/** The first of these that is a phone number, and the first that was typed when none can be read. */
export function phoneOf(...values: unknown[]): { phone: string | null; asTyped: string | null } {
  const typed = values.flatMap((value) => (plain(value, 200) ?? '').split(/[,;/]/)).map((one) => one.trim()).filter(Boolean);
  const phone = typed.map((one) => typedPhone(one)).find(Boolean) ?? null;
  return { phone, asTyped: phone ? null : (typed[0]?.slice(0, 60) ?? null) };
}
export const emailOf = (...values: unknown[]): string | null => values.map((value) => typedEmail(plain(value, 254))).find(Boolean) ?? null;

/** Only what was filled in. */
export const facts = (...pairs: [string, string | null][]): Enquiry['more'] => pairs.flatMap(([question, answer]) => (answer ? [{ question, answer: answer.slice(0, 300) }] : []));

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const IST_MINUTES = 330;
/** A day and a time of India as a moment. None without a time: a day alone says too little. */
export function indiaTime(text: string | null): Date | null {
  if (!text) return null;
  const time = /(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i.exec(text);
  const iso = /(\d{4})-(\d{1,2})-(\d{1,2})/.exec(text);
  const indian = iso ? null : /(\d{1,2})[-/ ]([a-z]{3,9}|\d{1,2})[-/ ,]+(\d{4})/i.exec(text);
  if (!time || (!iso && !indian)) return null;
  const [year, month, day] = iso
    ? [Number(iso[1]), Number(iso[2]), Number(iso[3])]
    : [Number(indian![3]), /\d/.test(indian![2]) ? Number(indian![2]) : MONTHS.indexOf(indian![2].slice(0, 3).toLowerCase()) + 1, Number(indian![1])];
  const half = time[4]?.toLowerCase();
  const hour = half ? (Number(time[1]) % 12) + (half === 'pm' ? 12 : 0) : Number(time[1]);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || Number(time[2]) > 59) return null;
  return new Date(Date.UTC(year, month - 1, day, hour, Number(time[2]) - IST_MINUTES, Number(time[3] ?? 0)));
}

const inIndia = (at: Date) => new Date(at.getTime() + IST_MINUTES * 60_000).toISOString();
/** The day in India, as `yyyy-mm-dd`. */
export const indiaDay = (at: Date): string => inIndia(at).slice(0, 10);
/** The clock in India, as `hh:mm:ss`. */
export const indiaClock = (at: Date): string => inIndia(at).slice(11, 19);
