import type { HrRequest } from '@/lib/hr/answer-request';
import { formatDate, monthName } from '@/lib/hr/dates';
import { inOneLine } from '@/lib/hr/job-text';
import { PLACE_KINDS, type PlaceKind } from '@/lib/hr/pay-setup-text';
import { rupees } from '@/lib/hr/payroll-format';
import { STATES } from '@/lib/hr/state-names';

/** Which shop is in which town or village, and what professional tax each of those takes. The website's features/hr/payroll/setup/PlacesCard and PlaceDialogs. */

export type ConfirmedAmounts = { from: string; amounts: number[]; document: string; documentDate: string; by: string; at: string };
/** A town or a village that takes professional tax. Amounts are whole rupees for a half-year. */
export type LocalBody = {
  id: string;
  name: string;
  kind: PlaceKind;
  /** The amounts of the law, one for each band. Null: they are not certain for this place. */
  startAmounts: number[] | null;
  /** The months whose pay the tax is taken from. */
  cutMonths: number[];
  /** From which half-year on, the newest first. */
  confirmed: ConfirmedAmounts[];
};
/** `isActive`: false for one that is switched off and still needed here. */
export type ShopWithPlace = { id: string; name: string; people: number; isActive: boolean; state: string | null; localBodyId: string | null };
export type LocalBodies = {
  /** The same as of Pay setup: one for the whole page. */
  version: number;
  /** The average income of a half-year up to which each band goes. Above the last one there is one band more. */
  upTo: number[];
  /** The first days of the half-years that can be confirmed, the newest first. */
  halfYears: string[];
  places: LocalBody[];
  shops: ShopWithPlace[];
};

const WHOSE_AMOUNT = 'Which one somebody pays goes by half of their pay in the tax year before, April to March.';
export const PLACE_WORDS = {
  addFirst: 'Add the towns and villages of your shops first.',
  about: 'It goes to the town or village of the shop. The amounts are for a half-year.',
  amounts: 'The amounts are for a half-year.',
  whose: WHOSE_AMOUNT,
  notConfirmed: 'Not confirmed yet',
  fromHint: 'The amounts hold until you confirm others.',
  documentHint: 'Such as a notice of the council, or your last receipt.',
  removes: 'Its confirmed amounts go with it. They stay in the change history.',
  outside: { title: 'The new payroll knows only the rules of Tamil Nadu', body: 'It cannot start while somebody works in a shop outside.' },
  done: { add: 'Place added', confirm: 'Amounts confirmed', remove: 'Place removed', shop: 'Place of the shop saved' },
} as const;

const kindText = ({ kind }: Pick<LocalBody, 'kind'>) => PLACE_KINDS.find(({ value }) => value === kind)?.title ?? kind;
/** "Town or city. Taken from the pay of August and January." */
export const placeText = (place: Pick<LocalBody, 'kind' | 'cutMonths'>) => `${kindText(place)}. Taken from the pay of ${inOneLine(place.cutMonths.map(monthName))}.`;
export const checkedText = ({ document, documentDate, by }: Pick<ConfirmedAmounts, 'document' | 'documentDate' | 'by'>) => `${document}, ${formatDate(documentDate)}. Confirmed by ${by}.`;

/** The new payroll knows the rules of this state alone. */
export const TAMIL_NADU = 'TN';
const NOT_SET = 'Not set';
/** In a shop outside there is no place to choose. */
export const shopFacts = ({ state, localBodyId }: Pick<ShopWithPlace, 'state' | 'localBodyId'>, places: readonly Pick<LocalBody, 'id' | 'name'>[]) => [
  { label: 'State', value: state ? STATES[state] ?? state : NOT_SET },
  { label: 'Town or village', value: places.find(({ id }) => id === localBodyId)?.name ?? (state && state !== TAMIL_NADU ? '—' : NOT_SET) },
];

/** The bands of the average income of a half-year, from the limits up to which they go. */
export const bandTexts = (upTo: readonly number[]): string[] => [
  ...upTo.map((limit, band) => (band === 0 ? `Up to ${rupees(limit)}` : `${rupees(upTo[band - 1] + 1)} to ${rupees(limit)}`)),
  `Above ${rupees(upTo[upTo.length - 1])}`,
];

/** One for the whole page: when somebody else has changed anything of it, nothing is saved. */
type Versioned = { version: number };

export type AddPlaceForm = Versioned & { kind: PlaceKind; name: string };
export const addStart = ({ version }: LocalBodies): AddPlaceForm => ({ version, kind: 'TOWN', name: '' });
/** There is one Chennai. */
export const kindsToAdd = (places: readonly Pick<LocalBody, 'kind'>[]) => PLACE_KINDS.filter(({ value }) => value !== 'CHENNAI' || !places.some(({ kind }) => kind === 'CHENNAI'));
/** The server gives Chennai its name. */
export const hasName = ({ kind }: Pick<AddPlaceForm, 'kind'>) => kind !== 'CHENNAI';
export const addProblems = (typed: AddPlaceForm): Record<string, string> => (hasName(typed) && !typed.name.trim() ? { name: 'Enter the name.' } : {});
export const addRequest = ({ kind, name, version }: AddPlaceForm): HrRequest => ({ path: '/payroll/local-bodies', body: { kind, name: hasName({ kind }) ? name.trim() : '', version } });
export const removeRequest = ({ id }: Pick<LocalBody, 'id'>, { version }: Versioned): HrRequest => ({ method: 'DELETE', path: `/payroll/local-bodies/${encodeURIComponent(id)}`, params: { version } });

export type ShopPlaceForm = Versioned & { state: string; localBodyId: string };
export const shopStart = ({ state, localBodyId }: ShopWithPlace, { version }: LocalBodies): ShopPlaceForm => ({ version, state: state ?? TAMIL_NADU, localBodyId: localBodyId ?? '' });
/** Short names that GST only reads in old numbers. */
const OLD_STATES: ReadonlySet<string> = new Set(['DD', 'AO']);
export const STATE_OPTIONS = Object.entries(STATES).filter(([value]) => !OLD_STATES.has(value)).map(([value, label]) => ({ value, label })).sort((one, other) => one.label.localeCompare(other.label));
const isInside = ({ state }: Pick<ShopPlaceForm, 'state'>) => state === TAMIL_NADU;
export const shopProblems = (typed: ShopPlaceForm): Record<string, string> => (isInside(typed) && !typed.localBodyId ? { localBodyId: 'Choose the town or village of the shop.' } : {});
export const shopRequest = ({ id }: Pick<ShopWithPlace, 'id'>, typed: ShopPlaceForm): HrRequest => ({
  method: 'PUT', path: `/payroll/shops/${encodeURIComponent(id)}/place`, body: { state: typed.state, localBodyId: isInside(typed) ? typed.localBodyId : null, version: typed.version },
});

/** The field of one band. */
type Box = `amount${number}`;
export const amountBox = (band: number): Box => `amount${band}`;
type Amounts = Record<Box, string>;
/** The amounts of a place from a half-year on, compared with a document of the place. */
export type ConfirmForm = Versioned & { from: string; document: string; documentDate: string } & Amounts;

const confirmedOn = ({ confirmed }: Pick<LocalBody, 'confirmed'>, halfYear: string) => confirmed.find(({ from }) => from <= halfYear);
/** What is suggested for a half-year: what was confirmed last before it or for it, or the amounts of the law. Empty where nobody knows them. */
function suggested(place: LocalBody, halfYear: string, bands: number): Amounts {
  const amounts = confirmedOn(place, halfYear)?.amounts ?? place.startAmounts;
  return Object.fromEntries(Array.from({ length: bands }, (_, band) => [amountBox(band), String(amounts?.[band] ?? '')])) as Amounts;
}
const bandsOf = ({ upTo }: Pick<LocalBodies, 'upTo'>) => upTo.length + 1;
/** `month`: the one that Pay setup is about. */
export function confirmStart(place: LocalBody, bodies: LocalBodies, month: string): ConfirmForm {
  const { version, halfYears } = bodies;
  const from = halfYears.find((day) => day <= `${month}-01`) ?? halfYears[0] ?? '';
  return { version, from, document: '', documentDate: '', ...suggested(place, from, bandsOf(bodies)) };
}
/** The amounts and the sentence about them belong to one half-year. */
export const withHalfYear = (place: LocalBody, bodies: LocalBodies, from: string): Partial<ConfirmForm> => ({ from, ...suggested(place, from, bandsOf(bodies)) });
/** Where the suggested amounts come from. */
export function sourceText(place: LocalBody, halfYear: string): string {
  const last = confirmedOn(place, halfYear);
  if (last) return `These amounts were confirmed from ${formatDate(last.from)} on. Compare them with a newer notice or receipt.`;
  if (place.startAmounts) return 'These are start values. A council can have raised them: compare them with its notice or your last receipt.';
  return 'There are no start values for this place, because the sources differ. Take the amounts from its notice or your last receipt.';
}

const typedAmounts = (typed: ConfirmForm, bodies: Pick<LocalBodies, 'upTo'>) => Array.from({ length: bandsOf(bodies) }, (_, band) => typed[amountBox(band)] ?? '');
/** What is wrong with the amounts as they were typed, by field. An empty one is no 0. */
function amountProblems(typed: readonly string[]): Record<string, string> {
  const amounts = typed.map((text) => (/^\d+$/.test(text.trim()) ? Number(text) : NaN));
  return Object.fromEntries(amounts.flatMap((amount, band) => {
    if (Number.isNaN(amount)) return [[amountBox(band), 'Enter whole rupees, 0 or more.']];
    return amount < amounts[band - 1] ? [[amountBox(band), 'It cannot be lower than the one before it.']] : [];
  }));
}
export const confirmProblems = (typed: ConfirmForm, bodies: LocalBodies): Record<string, string> => ({
  ...amountProblems(typedAmounts(typed, bodies)), ...(typed.document.trim() ? {} : { document: 'Say what you compared the amounts with.' }), ...(typed.documentDate ? {} : { documentDate: 'Choose the date.' }),
});
export const confirmRequest = ({ id }: Pick<LocalBody, 'id'>, typed: ConfirmForm, bodies: LocalBodies): HrRequest => ({
  path: `/payroll/local-bodies/${encodeURIComponent(id)}/confirm`,
  body: { from: typed.from, amounts: typedAmounts(typed, bodies).map(Number), document: typed.document.trim(), documentDate: typed.documentDate, version: typed.version },
});
