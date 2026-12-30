import type { CheckInWay } from './check-in-rule';

/** What the server makes of one check-in or check-out ("punch"): its time, its place, its marks and its state. No database here. */
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const MAX_LATE_DAYS = 35;
/** Metres. A worse reading says nothing. */
const MAX_ACCURACY = 200;

/**
 * `phoneTime` as an instant; null when it is not a time in the form `2026-12-24T08:58:03.120+05:30`, or with `Z`.
 */
export function readPhoneTime(text: string): Date | null {
  const wall = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3})(?:Z|[+-]\d{2}:\d{2})$/.exec(text)?.[1];
  // Date.parse can turn 30 February into a day of March.
  if (!wall || !isReal(wall)) return null;
  const time = new Date(text);
  return Number.isNaN(time.getTime()) ? null : time;
}

function isReal(wall: string): boolean {
  const time = new Date(`${wall}Z`);
  return !Number.isNaN(time.getTime()) && time.toISOString() === `${wall}Z`;
}

/** Whole minutes, as people see the times: every number can be worked out by hand from the day. */
export const wholeMinute = (time: Date): number => Math.floor(time.getTime() / MINUTE) * MINUTE;

/** What the phone says about when the tap was. */
export type Tap = { secondsAgo: number; timeSure: boolean; phoneTime: Date };

/** When the tap was. While `timeSure` is false, `secondsAgo` can be nonsense and is not looked at. */
export function tapTime({ secondsAgo, timeSure, phoneTime }: Tap, receivedAt: Date): Date | 'TOO_OLD' {
  const earliest = receivedAt.getTime() - MAX_LATE_DAYS * DAY;
  if (!timeSure) return phoneTime.getTime() >= earliest && phoneTime <= receivedAt ? phoneTime : receivedAt;
  const time = receivedAt.getTime() - Math.round(secondsAgo * 1000);
  return time < earliest ? 'TOO_OLD' : new Date(time);
}

/** Within one minute after the tap. When the time is not sure, nobody knows, and then nothing is refused. */
export const cameAtOnce = ({ secondsAgo, timeSure }: Pick<Tap, 'secondsAgo' | 'timeSure'>): boolean => timeSure && secondsAgo <= 60;

export type Place = 'AT_SHOP' | 'OUTSIDE' | 'UNKNOWN';
export type ShopName = { id: string; name: string };
export type ShopPlace = ShopName & { latitude: number | null; longitude: number | null; radius: number };
export type Reading = { latitude: number; longitude: number; accuracy: number; mock: boolean };

/**
 * Where the person is. `shop` is the shop they are at, else the nearest one, and `distance` the metres to it; `place` says
 * which. Both are null when there was nothing to compare.
 */
export type PlaceFound = { place: Place; shop: ShopName | null; distance: number | null };
const NOWHERE: PlaceFound = { place: 'UNKNOWN', shop: null, distance: null };

/** Metres between two points, along the surface of the earth. */
export function metresBetween(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const rad = (degrees: number) => (degrees * Math.PI) / 180;
  const h = Math.sin(rad(b.latitude - a.latitude) / 2) ** 2
    + Math.cos(rad(a.latitude)) * Math.cos(rad(b.latitude)) * Math.sin(rad(b.longitude - a.longitude) / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function findPlace(reading: Reading | null, shops: ShopPlace[]): PlaceFound {
  if (!reading) return NOWHERE;
  const near = shops
    .flatMap(({ id, name, latitude, longitude, radius }) => (latitude === null || longitude === null ? [] : [{ shop: { id, name }, radius, distance: Math.round(metresBetween(reading, { latitude, longitude })) }]))
    .sort((a, b) => a.distance - b.distance);
  if (!near.length) return NOWHERE;
  const useful = !reading.mock && reading.accuracy <= MAX_ACCURACY;
  // A nearer shop with a small radius does not hide one the person is at.
  const at = useful ? near.find(({ distance, radius }) => distance - reading.accuracy <= radius) : undefined;
  const { shop, distance } = at ?? near[0];
  return { place: at ? 'AT_SHOP' : useful ? 'OUTSIDE' : 'UNKNOWN', shop, distance };
}

/** Decided when the check-in arrives, and stored. FACE_DIFFERENT and FACE_NOT_CHECKED are added once its photo is here. */
export const STORED_MARKS = ['OUTSIDE', 'NO_LOCATION', 'POOR_LOCATION', 'FAKE_LOCATION', 'TIME_NOT_SURE', 'NEW_PHONE', 'NOT_BY_PHONE', 'FACE_DIFFERENT', 'FACE_NOT_CHECKED', 'FACE_NOT_REGISTERED'] as const;
export type StoredMark = (typeof STORED_MARKS)[number];
export type PunchMark = StoredMark | 'PHOTO_MISSING' | 'AFTER_TIME' | 'SENT_LATER';

export type Arrival = {
  tap: Pick<Tap, 'secondsAgo' | 'timeSure'>;
  location: Reading | null;
  /** The phone waits for approval. */
  newPhone: boolean;
  /** The rule of the person on the calendar day of the tap. */
  way: CheckInWay;
  mayBeOutside: boolean;
  /** Every shop where the person may check in, also those without a location. */
  shops: ShopPlace[];
  /** What the home shop says. Null without a home shop: then every place counts, and nothing is refused. */
  home: { outside: 'FLAG' | 'REFUSE'; noLocation: 'FLAG' | 'REFUSE' } | null;
};

/** What is stored with a check-in when it arrives. */
export function judgeArrival({ tap, location, newPhone, way, mayBeOutside, shops, home }: Arrival): PlaceFound & { refused: boolean; marks: StoredMark[] } {
  // With HR_MARKS no location is kept, so nothing that was worked out from it either.
  const found = way === 'HR_MARKS' ? NOWHERE : findPlace(location, shops);
  const always: StoredMark[] = [...(tap.timeSure ? [] : ['TIME_NOT_SURE' as const]), ...(newPhone ? ['NEW_PHONE' as const] : [])];
  if (way !== 'PHONE') return { ...found, refused: false, marks: [...always, 'NOT_BY_PHONE'] };

  const mark = placeMark(location, found.place, mayBeOutside || !home);
  // While no shop has a location, one from the phone would say nothing.
  const canCompare = shops.some(({ latitude, longitude }) => latitude !== null && longitude !== null);
  const rule = mark === 'OUTSIDE' ? home?.outside : mark === 'NO_LOCATION' && canCompare ? home?.noLocation : 'FLAG';
  return { ...found, refused: rule === 'REFUSE' && cameAtOnce(tap), marks: mark ? [mark, ...always] : always };
}

function placeMark(location: Reading | null, place: Place, mayBeOutside: boolean): StoredMark | null {
  if (!location) return 'NO_LOCATION';
  if (location.mock) return 'FAKE_LOCATION';
  if (location.accuracy > MAX_ACCURACY) return 'POOR_LOCATION';
  return place === 'OUTSIDE' && !mayBeOutside ? 'OUTSIDE' : null;
}

export type PunchFacts = PlaceFound & {
  id: string;
  kind: 'IN' | 'OUT';
  /** The time of the tap. */
  time: Date;
  receivedAt: Date;
  refused: boolean;
  marks: StoredMark[];
  /** When FACE_DIFFERENT came. Left out without it. */
  faceAt?: Date;
  /** The phone was approved after NEW_PHONE was stored. */
  phoneApproved: boolean;
  /** NONE: no photo was announced. NOT_KEPT: the server does not keep it, or no longer. */
  photo: 'NONE' | 'WAITING' | 'HERE' | 'NOT_KEPT';
  /** The last word of HR. */
  decision: (Word & { reason: string | null; by: string | null }) | null;
  /** What HR said before that, the newest first. */
  earlier: Word[];
};
type Word = { state: 'ACCEPTED' | 'REJECTED'; at: Date };

export type PunchState = 'COUNTED' | 'TO_CHECK' | 'REFUSED' | 'ACCEPTED' | 'REJECTED';

export type Punch = {
  id: string;
  kind: 'IN' | 'OUT';
  time: string;
  receivedAt: string;
  state: PunchState;
  marks: PunchMark[];
  shop: ShopName | null;
  place: Place;
  /** Metres to `shop`. Only when refused, or for HR. */
  distance: number | null;
  photo: 'NONE' | 'WAITING' | 'HERE';
  /** HR's words when rejected. */
  reason: string | null;
  /** Only for HR: who decided, when, and what they wrote. */
  decision?: { by: string | null; at: string; reason: string | null } | null;
};

/** Whether a check-in counts for the day. No mark changes this: what HR has to look at counts until HR rejects it. */
export const counts = ({ refused, decision }: Pick<PunchFacts, 'refused' | 'decision'>): boolean => (decision ? decision.state === 'ACCEPTED' : !refused);

/** HR made it count after this moment: until then it was refused or rejected. */
export function madeToCountAfter({ refused, faceAt, decision, earlier }: Pick<PunchFacts, 'refused' | 'faceAt' | 'decision' | 'earlier'>, moment: Date): boolean {
  // A mark about the face took the word before it away.
  const then = [decision, ...earlier].find((word) => word !== null && word.at <= moment && !(faceAt && faceAt > word.at && faceAt <= moment));
  return decision?.state === 'ACCEPTED' && (then ? then.state === 'REJECTED' : refused);
}

/** The same for one that is shown. */
export const isCounted = ({ state }: Pick<Punch, 'state'>): boolean => state !== 'REFUSED' && state !== 'REJECTED';

/** `afterTime`: a check-out after the last time for it, which punchesByDay finds. */
export function showPunch(punch: PunchFacts & { afterTime: boolean }, now: Date, forHr: boolean): Punch {
  const { id, kind, time, receivedAt, refused, place, shop, distance, photo, decision } = punch;
  const toCheck = marksToCheck(punch, now);
  // Only a note: that nobody could compare is no reason to look at the day.
  const notes: PunchMark[] = [...(punch.marks.includes('FACE_NOT_CHECKED') ? ['FACE_NOT_CHECKED' as const] : []), ...(receivedAt.getTime() - time.getTime() > MINUTE ? ['SENT_LATER' as const] : [])];
  return {
    id, kind, time: time.toISOString(), receivedAt: receivedAt.toISOString(),
    state: decision?.state ?? (refused ? 'REFUSED' : toCheck.length ? 'TO_CHECK' : 'COUNTED'),
    marks: [...toCheck, ...notes],
    shop, place, distance: refused || forHr ? distance : null,
    photo: photo === 'NOT_KEPT' ? 'NONE' : photo,
    reason: decision?.state === 'REJECTED' ? decision.reason : null,
    ...(forHr && { decision: decision && { by: decision.by, at: decision.at.toISOString(), reason: decision.reason } }),
  };
}

/** The marks HR has to look at, as they are now. */
function marksToCheck({ marks, phoneApproved, photo, receivedAt, afterTime }: PunchFacts & { afterTime: boolean }, now: Date): PunchMark[] {
  const dayOver = now.getTime() - receivedAt.getTime() >= DAY;
  // Nobody asked for a photo when the person did not have to check in by phone.
  const photoMissing = !marks.includes('NOT_BY_PHONE') && (photo === 'NONE' || (photo === 'WAITING' && dayOver));
  return [
    ...marks.filter((mark) => mark !== 'FACE_NOT_CHECKED' && (mark !== 'NEW_PHONE' || !phoneApproved)),
    ...(photoMissing ? ['PHOTO_MISSING' as const] : []),
    ...(afterTime ? ['AFTER_TIME' as const] : []),
  ];
}
