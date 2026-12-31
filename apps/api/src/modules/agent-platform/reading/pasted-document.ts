import { saidDate, saidExpiry, saidNumber, saidRate } from '../ai/tools/said-values';
import { withRatePer } from '@/modules/units/stock-unit';
import { isUnitWord, measureRatio, unitSaid } from '@/modules/units/unit-words';
import type { DraftAction } from './reading-draft';
import type { TypedLine } from './typed-reading.service';

/**
 * A whole order, receipt or issue list pasted as text: a heading ("PURCHASE ORDER"), the supplier, and each product with its
 * quantity, in English or Tamil, one field to a line or one product to a line. It names everything, so it is drafted in code:
 * nothing is left to a model that might answer without drafting. Only a message that is surely such a document is taken; one
 * line that cannot be read, and the whole message goes to the assistant instead of half of it.
 */
export type PastedAction = Extract<DraftAction, 'purchase_order' | 'goods_receipt' | 'goods_issue' | 'sales_order'>;
export type PastedDocument = {
  action: PastedAction;
  party: string | null;
  date: string | null;
  lines: TypedLine[];
  /** What the paper says it comes to, when it says so. */
  total: number | null;
  /** Costs that are not a product ("Van Rent"): said to the person, never dropped in silence. */
  charges: Array<{ label: string; amount: number }>;
  /** Why goods leave the store, when the text says so. */
  purpose: 'Usage' | 'Production' | 'Maintenance' | 'Damage' | 'Transfer' | null;
  /** More documents of the same kind behind the first one. */
  more: number;
};

const MAX_TEXT = 12_000;
const HEADINGS: Array<[PastedAction, RegExp]> = [
  ['goods_receipt', /^(?:purchase\s*inward|goods\s*(?:receipts?|received|inward)|grn)$/],
  ['purchase_order', /^purchase\s*orders?$/],
  ['goods_issue', /^(?:goods\s*(?:issues?|issued)|stock\s*(?:issues?|issued|out))$/],
  ['sales_order', /^sales?\s*orders?$/],
];

type Key = 'code' | 'name' | 'quantity' | 'unit' | 'batch' | 'expiry' | 'rate' | 'party' | 'customer' | 'date' | 'total' | 'charge' | 'skip';
const KEYS: Array<[Key, RegExp]> = [
  ['code', /^(?:sku|(?:product|item)\s*code|code)$/],
  ['name', /^(?:product|item|product\s*name|item\s*name|particulars?|பொருள்|பொருளின்\s*பெயர்)$/],
  ['quantity', /^(?:quantity|qty|nos|அளவு|எண்ணிக்கை)$/],
  ['rate', /^(?:rate|price|unit\s*price|unit\s*rate|selling\s*price|purchase\s*(?:price|rate)|buying\s*price|cost|விலை)$/],
  ['unit', /^(?:unit|uom|அலகு)$/],
  ['batch', /^batch(?:\s*(?:no|number))?$/],
  ['expiry', /^(?:exp|expiry|expires)(?:\s*(?:date|on))?$/],
  ['party', /^(?:supplier|vendor|supplier\s*name|vendor\s*name|சப்ளையர்)$/],
  ['customer', /^(?:customer|customer\s*name|buyer|வாடிக்கையாளர்)$/],
  ['date', /^(?:date|po\s*date|bill\s*date|order\s*date|தேதி|நாள்)$/],
  ['total', /^(?:invoice\s*amount|bill\s*amount|grand\s*total|net\s*(?:amount|total)|மொத்த\s*தொகை)$/],
  ['charge', /^.*(?:rent|freight|delivery|transport|loading|cooly|coolie|வாடகை).*$/],
  [
    'skip',
    /^(?:total(?:\s*(?:amount|qty|quantity|value))?|மொத்தம்|amount|gross|discount|mrp|[cs]?gst.*|igst.*|tax.*|sub\s*total|round\s*off|bill\s*(?:no|number|description)|inv(?:oice)?\s*(?:no|number)|invoice\s*date|document\s*type|to|phone|mobile|செல்|calculation|remarks?|note|category|hsn.*|mfg.*|address|gstin)$/,
  ],
];
const keyOf = (label: string): Key | null => KEYS.find(([, pattern]) => pattern.test(label))?.[0] ?? null;

const NUM = String.raw`\d[\d,]*(?:\.\d+)?`;
const UNIT = String.raw`[\p{L}\p{M}]{1,15}`;
const MONEY = String.raw`(?:₹|rs\.?|inr)`;
const clean = (line: string) => line.replace(/[*_~`]+/g, '').replace(/^\s*(?:[-–•·▪]|\d{1,3}[.)])\s+/, '').replace(/\s+/g, ' ').trim();

type Open = { code: string | null; name: string | null; quantity: number | null; unit: string | null; rate: number | null; per: string | null; batch?: string; expiry?: string };
const blank = (): Open => ({ code: null, name: null, quantity: null, unit: null, rate: null, per: null });

const PACKS = new RegExp(`^\\s*(${NUM})\\s*(${UNIT})\\s*[x×*]\\s*(${NUM})\\s*(${UNIT})\\.?\\s*(?:=\\s*(${NUM})\\s*(${UNIT})?\\.?\\s*)?$`, 'iu');
const num = (raw: string) => Number(raw.replace(/,/g, ''));

/** "10 Box x 180 Pkt = 1800 Pkt" is 1800 Pkt, with or without its sum; "30 கிலோ" is 30 கிலோ. */
function quantityOf(value: string): { quantity: number; unit: string | null } | null {
  const packs = PACKS.exec(value);
  if (packs && isUnitWord(packs[4]!)) {
    const total = num(packs[1]!) * num(packs[3]!);
    // Its own sum does not agree: not ours to settle.
    return packs[5] && Math.abs(num(packs[5]) - total) > 0.001 ? null : { quantity: total, unit: packs[4]! };
  }
  const text = value.includes('=') ? value.slice(value.lastIndexOf('=') + 1) : value;
  const m = new RegExp(`^\\s*(${NUM})\\s*(${UNIT})?\\.?\\s*$`, 'u').exec(text);
  return m ? { quantity: Number(m[1]!.replace(/,/g, '')), unit: m[2] ?? null } : null;
}
/** "₹4.34 / Pkt" is 4.34 for a Pkt. */
function rateOf(value: string): { rate: number; per: string | null } | null {
  const { rate, per } = saidRate(value);
  return rate === null || moneyOf(value) === null ? null : { rate, per };
}
/** "₹4.34 / Pkt" is 4.34. */
function moneyOf(value: string): number | null {
  const m = new RegExp(`^\\s*${MONEY}?\\s*(${NUM})\\s*(?:\\/-?|per)?\\s*(?:\\d*\\s*${UNIT})?\\.?\\s*$`, 'iu').exec(value);
  return m ? saidNumber(m[1]) : null;
}

const looksLikeCode = (text: string) => /^[A-Za-z]{1,8}[-_/ ]?\d{1,8}[A-Za-z]?$/.test(text);

const TIMES = new RegExp(`^(${NUM}\\s*${UNIT}?)\\s*[x×@]\\s*(${MONEY}?\\s*${NUM}[^=]*?)(?:\\s*=\\s*(.*))?$`, 'iu');

/** A price behind "x", with what it is for: said ("/kg"), or shown by the line's own sum ("500 g x ₹45 = ₹22.50" is 45 a kilo). */
function priceOf(read: { quantity: number; unit: string | null }, said: string, sum: string | undefined): { rate: number | null; per: string | null } {
  const price = rateOf(said);
  if (!price) return { rate: null, per: null };
  const total = sum === undefined ? null : moneyOf(sum);
  const big = read.unit ? ['kg', 'l'].find((u) => (measureRatio(u, read.unit!) ?? 1) > 1) : undefined;
  if (!price.per && big && total !== null && Math.abs((read.quantity * price.rate) / 1000 - total) <= 1) return { rate: price.rate, per: big };
  return price;
}

/** The same with no dashes: "Rice 10 kg ₹45", "Sugar 5 kg x 42". Only with a unit that is one, so "Sunrice 5" stays a name. */
const PLAIN = new RegExp(`^(.*\\p{L}.*?)\\s+(${NUM}\\s*(${UNIT}))\\.?(?:\\s+([x×@])?\\s*(${MONEY}?\\s*${NUM}.*))?$`, 'iu');
function plainLine(line: string): (Open & { bare: boolean }) | null {
  const m = PLAIN.exec(line);
  if (!m || !isUnitWord(m[3]!) || /[:|]/.test(line) || m[1]!.includes('=')) return null;
  const read = quantityOf(m[2]!);
  if (!read) return null;
  const [price, sum] = (m[5] ?? '').split('=');
  const rate = m[5] ? priceOf(read, price!, sum) : null;
  if (rate && rate.rate === null) return null;
  return { ...blank(), name: m[1]!.trim(), ...read, ...(rate ?? {}), bare: Boolean(rate && !m[4] && !rate.per) };
}
/** A figure with a unit behind it: a line that has one is about goods. */
const hasQuantity = (line: string) => [...line.matchAll(new RegExp(`(?<![\\p{L}\\d.])\\d[\\d,.]*\\s*(${UNIT})`, 'giu'))].some((m) => isUnitWord(m[1]!));

/** One product on one line: "DRY-003 - Milk - 60 Ltr x ₹71 = ₹4,260", "கடுகு - 1 Kg - ₹130", "தக்காளி - 113 கிலோ". */
function productLine(line: string): (Open & { bare: boolean }) | null {
  const parts = line.split(/\s+[-–]\s*|(?<=[\p{L}\p{M})])[-–]\s+/u).map((p) => p.trim()).filter(Boolean);
  if (parts.length < 2) return null;
  const out = { ...blank(), bare: false };
  if (looksLikeCode(parts[0]!)) out.code = parts.shift()!;
  const names: string[] = [];
  for (const part of parts) {
    if (out.quantity === null) {
      const packs = quantityOf(part);
      // Packs whose own sum is wrong: not read as something else.
      if (!packs && isUnitWord(PACKS.exec(part)?.[4] ?? '')) return null;
      const times = packs ? null : TIMES.exec(part);
      const read = packs ?? (times ? quantityOf(times[1]!) : null);
      if (read && (names.length || out.code)) {
        out.quantity = read.quantity;
        out.unit = read.unit;
        if (times) Object.assign(out, priceOf(read, times[2]!, times[3]));
        continue;
      }
      names.push(part);
      continue;
    }
    const price = rateOf(part);
    if (price === null) return null;
    // A price with no "x": for one unit, or for the whole line; the total tells which (see below).
    if (out.rate === null) {
      Object.assign(out, price);
      out.bare = price.per === null;
    }
  }
  out.name = names.join(' - ') || null;
  return out.quantity !== null && (out.name || out.code) ? out : null;
}

function purposeOf(text: string): PastedDocument['purpose'] {
  if (/\bproduction\b/i.test(text)) return 'Production';
  if (/\bmaintenance\b/i.test(text)) return 'Maintenance';
  if (/\bdamaged?\b/i.test(text)) return 'Damage';
  if (/\btransfer\b/i.test(text)) return 'Transfer';
  return /\b(?:kitchen|canteen|usages?|used|office|consumption|own\s*use)\b/i.test(text) ? 'Usage' : null;
}

/** What a line says as a heading: the document, a date behind it, and its number when there are several. */
function headingOf(line: string): { action: PastedAction; date: string | null } | null {
  let text = line.toLowerCase().replace(/[.!:✅]+$/u, '').trim();
  let date: string | null = null;
  const dated = /^(.*?)\s*[-–:]?\s*(\d{1,2}[./-]\d{1,2}[./-]\d{2,4})$/.exec(text);
  if (dated) {
    date = saidDate(dated[2]);
    text = dated[1]!;
  }
  text = text.replace(/\s*[-–#]?\s*\d{1,2}$/, '').replace(/^(?:இதை\s+)?create\s+(?:a\s+)?/, '').replace(/\s+create$/, '').trim();
  const action = HEADINGS.find(([, pattern]) => pattern.test(text))?.[0];
  return action ? { action, date } : null;
}

export function parsePastedDocument(raw: string): PastedDocument | null {
  if (raw.length > MAX_TEXT || !raw.includes('\n')) return null;
  const rows = raw.split(/\r?\n/).map(clean).filter(Boolean);
  if (rows.length < 3) return null;

  let action: PastedAction | null = null;
  let party: string | null = null;
  let date: string | null = null;
  let total: number | null = null;
  let more = 0;
  const charges: PastedDocument['charges'] = [];
  const lines: Array<Open & { bare?: boolean }> = [];
  const now: { open: Open | null } = { open: null };
  const close = (): boolean => {
    const done = now.open;
    now.open = null;
    if (!done) return true;
    if (!done.name && !done.code) return done.quantity === null;
    if (done.quantity === null) return false;
    lines.push(done);
    return true;
  };
  const block = (): Open => (now.open ??= blank());

  for (const row of rows) {
    const heading = headingOf(row);
    if (heading) {
      // "CREATE PURCHASE ORDER" at the end closes the document; the same heading with products behind it starts another.
      if (!close()) return null;
      if (lines.length && action) {
        const rest = rows.slice(rows.indexOf(row) + 1);
        if (rest.some((r) => /^(?:sku|product|பொருள்)\s*[:-]/i.test(r))) {
          more = rest.filter((r) => headingOf(r) && !/^create/i.test(r)).length + (/^(?:இதை\s+)?create/i.test(row) ? 0 : 1);
          break;
        }
        continue;
      }
      action = heading.action;
      date = heading.date ?? date;
      continue;
    }
    // "Rate: ₹36 | அளவு: 30 கிலோ": several fields on one line.
    const fields = row.split(/\s*\|\s*/);
    const pairs = fields.map((f) => /^([^:]{1,40}?)\s*:\s*(.*)$/u.exec(f));
    if (pairs.every(Boolean)) {
      for (const pair of pairs) {
        const label = pair![1]!.toLowerCase().trim();
        const value = pair![2]!.trim();
        const key = keyOf(label);
        if (key === 'code') {
          if (now.open && (now.open.code || now.open.quantity !== null) && !close()) return null;
          const code = value.split(/\s+[-–]\s+|\s{2,}/)[0]!;
          // "As per Master": the code is for us to find.
          block().code = /\d/.test(code) ? code : null;
        } else if (key === 'name') {
          if (now.open?.name && !close()) return null;
          block().name = value || null;
        } else if (key === 'quantity') {
          const read = quantityOf(value);
          if (!read) return null;
          const open = block();
          Object.assign(open, read, { unit: read.unit ?? open.unit });
        } else if (key === 'unit') {
          // The unit on its own line, for the figure above or below it.
          if (now.open && unitSaid(value)) now.open.unit ??= unitSaid(value);
        } else if (key === 'batch') {
          if (now.open && value) now.open.batch = value.slice(0, 60);
        } else if (key === 'expiry') {
          const expiry = saidExpiry(value);
          if (now.open && expiry) now.open.expiry = expiry;
        } else if (key === 'rate') {
          if (now.open) Object.assign(now.open, rateOf(value) ?? { rate: null, per: null });
        } else if (key === 'party' || key === 'customer') party = value.replace(/[,\s]+$/, '') || party;
        else if (key === 'date') date = saidDate(value.split(/\s+to\s+/i).at(-1)!) ?? date;
        else if (key === 'total') total = moneyOf(value) ?? total;
        else if (key === 'charge') {
          const amount = moneyOf(value);
          if (amount) charges.push({ label: pair![1]!.trim().slice(0, 40), amount });
        }
        // Any other label is something this draft has no place for: a bill number, a tax split.
      }
      continue;
    }
    const dashParty = /^(supplier|customer)\s*[-–]\s*(.+)$/i.exec(row);
    if (dashParty) {
      party ??= dashParty[2]!.trim();
      continue;
    }
    const product = productLine(row) ?? plainLine(row);
    if (product) {
      if (!close()) return null;
      lines.push(product);
      continue;
    }
    // Goods this cannot read ("Rice - 10 kg - urgent"): the whole message goes to the assistant, never without that line.
    if (action && hasQuantity(row)) return null;
    // Anything else is talk ("Today Milk Purchase ready sir"): a greeting, an address, a note.
  }
  if (!close() || !action || !lines.length || lines.some((l) => !(l.quantity! > 0))) return null;

  // "1 Kg - ₹130 … total ₹510": when only the plain prices add up to the total, each was for its whole line.
  const bare = lines.filter((l) => l.bare);
  const stated = total ?? rows.map((r) => /^மொத்தம்\s*:\s*(.*)$/u.exec(r)?.[1]).map((v) => (v ? moneyOf(v) : null)).filter((v) => v !== null).at(-1) ?? null;
  if (bare.length === lines.length && stated !== null) {
    const near = (n: number) => Math.abs(n - stated) <= 1;
    const each = lines.reduce((sum, l) => sum + l.quantity! * (l.rate ?? 0), 0);
    const whole = lines.reduce((sum, l) => sum + (l.rate ?? 0), 0);
    if (!near(each) && near(whole)) for (const l of lines) l.rate = Math.round((l.rate! / l.quantity!) * 10_000) / 10_000;
  }
  const priced = lines.map((l) => ({ ...l, ...withRatePer({ quantity: l.quantity, unit: l.unit, rate: action === 'goods_issue' ? null : l.rate }, l.per) }));
  // A price per packet for a quantity in boxes: nothing here can say what the line costs.
  if (action !== 'goods_issue' && priced.some((l, i) => l.rate === null && lines[i]!.rate !== null)) return null;
  return {
    action,
    party,
    date,
    lines: priced.map((l) => ({ name: l.name ?? l.code!, code: l.code, quantity: l.quantity, unit: l.unit, rate: l.rate, ...(l.batch ? { batch: l.batch } : {}), ...(l.expiry ? { expiry: l.expiry } : {}) })),
    total: stated,
    charges,
    purpose: action === 'goods_issue' ? purposeOf(raw) : null,
    more,
  };
}
