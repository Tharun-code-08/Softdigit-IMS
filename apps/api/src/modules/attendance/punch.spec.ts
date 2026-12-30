import { accepted, at, checkIn, checkOut, MAIN, rejected, SECOND } from './attendance.testing';
import { cameAtOnce, counts, findPlace, judgeArrival, metresBetween, readPhoneTime, showPunch, tapTime, type Arrival, type PunchFacts, type Reading, type ShopPlace, type StoredMark } from './punch';

const MINUTE = 60;
const DAY = 24 * 60 * MINUTE;

describe('the time of a check-in', () => {
  const now = at('24 09:07');
  const phoneTime = at('24 03:00');
  const sure = (secondsAgo: number) => tapTime({ secondsAgo, timeSure: true, phoneTime }, now);
  const unsure = (phone: Date, secondsAgo = 0) => tapTime({ secondsAgo, timeSure: false, phoneTime: phone }, now);

  it('is the clock of the server minus the seconds since the tap, and not what the phone says', () => {
    expect(sure(9 * MINUTE)).toEqual(at('24 08:58'));
    expect(sure(0)).toEqual(now);
    expect(sure(1.25)).toEqual(new Date(now.getTime() - 1250));
  });

  it('35 days ago is taken, a second more is too old', () => {
    expect(sure(35 * DAY)).toEqual(at('2026-11-19 09:07'));
    expect(sure(35 * DAY + 1)).toBe('TOO_OLD');
  });

  describe('when it is not sure', () => {
    it('is the time of the phone in the last 35 days, both ends included', () => {
      expect(unsure(at('24 08:58'))).toEqual(at('24 08:58'));
      expect(unsure(now)).toEqual(now);
      expect(unsure(at('2026-11-19 09:07'))).toEqual(at('2026-11-19 09:07'));
    });

    it('is the time received when the phone says something later or older', () => {
      expect(unsure(new Date(now.getTime() + 1))).toEqual(now);
      expect(unsure(new Date(at('2026-11-19 09:07').getTime() - 1))).toEqual(now);
      expect(unsure(at('1970-01-01 05:30'))).toEqual(now);
    });

    it.each([[50 * 365 * DAY], [-50 * 365 * DAY], [-1], [NaN]])('never looks at the seconds and is never too old: %s', (secondsAgo) => {
      expect(unsure(at('24 08:58'), secondsAgo)).toEqual(at('24 08:58'));
      expect(unsure(at('2030-01-01 00:00'), secondsAgo)).toEqual(now);
    });
  });

  it('came at once: within one minute, and only when the time is sure', () => {
    expect(cameAtOnce({ secondsAgo: 60, timeSure: true })).toBe(true);
    expect(cameAtOnce({ secondsAgo: 60.001, timeSure: true })).toBe(false);
    expect(cameAtOnce({ secondsAgo: 0, timeSure: false })).toBe(false);
  });
});

describe('phoneTime', () => {
  it('is read in exactly the form the app sends', () => {
    expect(readPhoneTime('2026-12-24T08:58:03.120+05:30')?.toISOString()).toBe('2026-12-24T03:28:03.120Z');
    expect(readPhoneTime('2026-12-24T03:28:03.120Z')?.toISOString()).toBe('2026-12-24T03:28:03.120Z');
    expect(readPhoneTime('2026-12-24T01:28:03.120-02:00')?.toISOString()).toBe('2026-12-24T03:28:03.120Z');
    expect(readPhoneTime('2028-02-29T00:00:00.000Z')?.toISOString()).toBe('2028-02-29T00:00:00.000Z');
  });

  it.each([
    '2026-12-24T08:58:03+05:30', '2026-12-24T08:58:03.12+05:30', '2026-12-24T08:58:03.120', '2026-12-24T08:58:03.120+0530', '2026-12-24 08:58:03.120+05:30',
    '2026-12-24', '2026-02-30T08:58:03.120Z', '2026-13-01T08:58:03.120Z', '2026-12-24T24:00:00.000Z', '2026-12-24T08:60:03.120Z', '2026-12-24T08:58:03.120+99:00',
    ' 2026-12-24T08:58:03.120Z', '2026-12-24T08:58:03.120Z\n', '',
  ])('cannot be read: %j', (text) => {
    expect(readPhoneTime(text)).toBeNull();
  });
});

const HERE = { latitude: 13, longitude: 80 };
/** A point so many metres north. One degree is 111,194.93 m on a globe with a radius of 6,371 km. */
const north = (metres: number) => ({ latitude: 13 + metres / 111_194.93, longitude: 80 });
const reading = (metres: number, accuracy = 10, mock = false): Reading => ({ ...north(metres), accuracy, mock });
const main: ShopPlace = { ...MAIN, ...HERE, radius: 100 };
const second: ShopPlace = { ...SECOND, ...north(1000), radius: 100 };
const nowhere: ShopPlace = { ...SECOND, latitude: null, longitude: null, radius: 100 };

describe('where the person is', () => {
  it('measures metres along the earth', () => {
    expect(metresBetween(HERE, HERE)).toBe(0);
    expect(metresBetween(HERE, { latitude: 14, longitude: 80 })).toBeCloseTo(111_194.93, 1);
    expect(metresBetween({ latitude: 0, longitude: 179.5 }, { latitude: 0, longitude: -179.5 })).toBeCloseTo(111_194.93, 1);
    // At 60 degrees north a degree of longitude is half as long.
    expect(metresBetween({ latitude: 60, longitude: 10 }, { latitude: 60, longitude: 10.01 })).toBeCloseTo(555.97, 1);
    expect(metresBetween({ latitude: 90, longitude: 0 }, { latitude: -90, longitude: 0 })).toBeCloseTo(Math.PI * 6_371_000, 0);
  });

  it.each([
    [100, 0, 'AT_SHOP'], [101, 0, 'OUTSIDE'],
    [110, 10, 'AT_SHOP'], [111, 10, 'OUTSIDE'],
    // The accuracy may take away up to 200 m.
    [300, 200, 'AT_SHOP'], [301, 200, 'OUTSIDE'], [0, 200, 'AT_SHOP'], [0, 200.1, 'UNKNOWN'],
  ])('%s m away with an accuracy of %s m, radius 100: %s', (metres, accuracy, place) => {
    expect(findPlace(reading(metres, accuracy), [main])).toEqual({ place, shop: MAIN, distance: metres });
  });

  it('the nearest shop counts', () => {
    expect(findPlace(reading(980), [main, second])).toEqual({ place: 'AT_SHOP', shop: SECOND, distance: 20 });
    expect(findPlace(reading(400), [second, main])).toEqual({ place: 'OUTSIDE', shop: MAIN, distance: 400 });
    // At both: the nearer one.
    expect(findPlace(reading(40), [{ ...second, ...north(100) }, main])).toEqual({ place: 'AT_SHOP', shop: MAIN, distance: 40 });
  });

  it('a nearer shop with a small radius does not hide one the person is at', () => {
    expect(findPlace(reading(400), [main, { ...second, radius: 1000 }])).toEqual({ place: 'AT_SHOP', shop: SECOND, distance: 600 });
  });

  it('a fake reading proves no place', () => {
    expect(findPlace(reading(0, 10, true), [main])).toEqual({ place: 'UNKNOWN', shop: MAIN, distance: 0 });
  });

  it('nothing to compare: no reading, no shop, no shop with a location', () => {
    const unknown = { place: 'UNKNOWN', shop: null, distance: null };
    expect(findPlace(null, [main])).toEqual(unknown);
    expect(findPlace(reading(0), [])).toEqual(unknown);
    expect(findPlace(reading(0), [nowhere])).toEqual(unknown);
    expect(findPlace(reading(0), [nowhere, main])).toEqual({ place: 'AT_SHOP', shop: MAIN, distance: 0 });
  });
});

describe('what the server sees when a check-in arrives', () => {
  const REFUSE = { outside: 'REFUSE', noLocation: 'REFUSE' } as const;
  const FLAG = { outside: 'FLAG', noLocation: 'FLAG' } as const;
  const arrive = (more: Partial<Arrival> = {}) =>
    judgeArrival({ tap: { secondsAgo: 5, timeSure: true }, location: reading(0), newPhone: false, way: 'PHONE', mayBeOutside: false, shops: [main], home: REFUSE, ...more });
  const answer = (more: Partial<Arrival>) => {
    const { refused, marks } = arrive(more);
    return [refused ? 'refused' : 'counts', ...marks].join(' ');
  };
  const atOnce = { tap: { secondsAgo: 60, timeSure: true } };
  const later = { tap: { secondsAgo: 61, timeSure: true } };

  // Every line of the table: at once, and later.
  it.each<[string, Partial<Arrival>, string, string]>([
    ['at an allowed shop', {}, 'counts', 'counts'],
    ['at another allowed shop', { shops: [main, second], location: reading(1000) }, 'counts', 'counts'],
    ['outside, REFUSE', { location: reading(500) }, 'refused OUTSIDE', 'counts OUTSIDE'],
    ['outside, REFUSE, accuracy of 200 m', { location: reading(500, 200) }, 'refused OUTSIDE', 'counts OUTSIDE'],
    ['outside, FLAG', { location: reading(500), home: FLAG }, 'counts OUTSIDE', 'counts OUTSIDE'],
    ['outside, only the rule for no location says REFUSE', { location: reading(500), home: { outside: 'FLAG', noLocation: 'REFUSE' } }, 'counts OUTSIDE', 'counts OUTSIDE'],
    ['outside, and the person may', { location: reading(500), mayBeOutside: true }, 'counts', 'counts'],
    ['no location, REFUSE', { location: null }, 'refused NO_LOCATION', 'counts NO_LOCATION'],
    ['no location, REFUSE, and the person may be outside', { location: null, mayBeOutside: true }, 'refused NO_LOCATION', 'counts NO_LOCATION'],
    ['no location, FLAG', { location: null, home: FLAG }, 'counts NO_LOCATION', 'counts NO_LOCATION'],
    ['no location, only the rule for outside says REFUSE', { location: null, home: { outside: 'REFUSE', noLocation: 'FLAG' } }, 'counts NO_LOCATION', 'counts NO_LOCATION'],
    ['a fake location at the shop', { location: reading(0, 10, true) }, 'counts FAKE_LOCATION', 'counts FAKE_LOCATION'],
    ['a fake location outside, REFUSE', { location: reading(500, 10, true) }, 'counts FAKE_LOCATION', 'counts FAKE_LOCATION'],
    ['worse than 200 m, REFUSE', { location: reading(5000, 201) }, 'counts POOR_LOCATION', 'counts POOR_LOCATION'],
    ['worse than 200 m, and the person may be outside', { location: reading(5000, 201), mayBeOutside: true }, 'counts POOR_LOCATION', 'counts POOR_LOCATION'],
    ['worse than 200 m, and no shop to compare it with', { shops: [nowhere], location: reading(0, 201) }, 'counts POOR_LOCATION', 'counts POOR_LOCATION'],
    ['no allowed shop has a location yet', { shops: [nowhere], location: reading(500) }, 'counts', 'counts'],
    ['the person has no shop', { shops: [], home: null, location: reading(500) }, 'counts', 'counts'],
    ['no location and no shop to compare it with, REFUSE', { shops: [nowhere], location: null }, 'counts NO_LOCATION', 'counts NO_LOCATION'],
    ['outside the shops with a location, while another allowed shop has none', { shops: [main, nowhere], location: reading(500) }, 'refused OUTSIDE', 'counts OUTSIDE'],
    ['outside the other allowed shops, without a home shop', { shops: [second], home: null, location: reading(0) }, 'counts', 'counts'],
    ['no location, without a home shop', { shops: [second], home: null, location: null }, 'counts NO_LOCATION', 'counts NO_LOCATION'],
    ['worse than 200 m, without a home shop', { shops: [second], home: null, location: reading(0, 201) }, 'counts POOR_LOCATION', 'counts POOR_LOCATION'],
  ])('%s', (_, more, first, second_) => {
    expect(answer({ ...more, ...atOnce })).toBe(first);
    expect(answer({ ...more, ...later })).toBe(second_);
  });

  it('names the shop and the distance, also when refused', () => {
    expect(arrive({ location: reading(500) })).toEqual({ refused: true, marks: ['OUTSIDE'], place: 'OUTSIDE', shop: MAIN, distance: 500 });
  });

  it('never refuses while the time is not sure', () => {
    const tap = { secondsAgo: 0, timeSure: false };
    expect(answer({ tap })).toBe('counts TIME_NOT_SURE');
    expect(answer({ tap, location: reading(500) })).toBe('counts OUTSIDE TIME_NOT_SURE');
    expect(answer({ tap, location: null })).toBe('counts NO_LOCATION TIME_NOT_SURE');
  });

  it('marks a phone that waits for approval', () => {
    expect(answer({ newPhone: true })).toBe('counts NEW_PHONE');
    expect(answer({ newPhone: true, location: reading(500) })).toBe('refused OUTSIDE NEW_PHONE');
  });

  it('HR_MARKS: keeps nothing of the location, refuses nothing', () => {
    expect(arrive({ way: 'HR_MARKS', location: reading(500) })).toEqual({ refused: false, marks: ['NOT_BY_PHONE'], place: 'UNKNOWN', shop: null, distance: null });
    expect(answer({ way: 'HR_MARKS', location: null })).toBe('counts NOT_BY_PHONE');
    expect(answer({ way: 'HR_MARKS', location: reading(0, 10, true) })).toBe('counts NOT_BY_PHONE');
  });

  it('NOT_NEEDED: refuses nothing either', () => {
    expect(arrive({ way: 'NOT_NEEDED', location: reading(500) })).toEqual({ refused: false, marks: ['NOT_BY_PHONE'], place: 'OUTSIDE', shop: MAIN, distance: 500 });
    expect(answer({ way: 'NOT_NEEDED', location: null })).toBe('counts NOT_BY_PHONE');
  });
});

describe('the state and the marks of a check-in', () => {
  const NOW = at('24 12:00');
  const show = (punch: PunchFacts, { now = NOW, afterTime = false, forHr = false } = {}) => showPunch({ ...punch, afterTime }, now, forHr);
  const state = (...args: Parameters<typeof show>) => {
    const { state: is, marks } = show(...args);
    return [is, ...marks].join(' ');
  };

  it('answers every field', () => {
    expect(show(checkIn('24 08:58'))).toEqual({
      id: 'IN 24 08:58', kind: 'IN', time: '2026-12-24T03:28:00.000Z', receivedAt: '2026-12-24T03:28:05.000Z', state: 'COUNTED', marks: [],
      shop: MAIN, place: 'AT_SHOP', distance: null, photo: 'HERE', reason: null,
    });
  });

  it.each<[StoredMark]>([['OUTSIDE'], ['NO_LOCATION'], ['POOR_LOCATION'], ['FAKE_LOCATION'], ['TIME_NOT_SURE'], ['NOT_BY_PHONE']])('%s is to check, also after the phone was approved', (mark) => {
    expect(state(checkIn('24 08:58', { marks: [mark] }))).toBe(`TO_CHECK ${mark}`);
    expect(state(checkIn('24 08:58', { marks: [mark], phoneApproved: true }))).toBe(`TO_CHECK ${mark}`);
  });

  it('NEW_PHONE goes away when the phone is approved', () => {
    expect(state(checkIn('24 08:58', { marks: ['NEW_PHONE'] }))).toBe('TO_CHECK NEW_PHONE');
    expect(state(checkIn('24 08:58', { marks: ['NEW_PHONE'], phoneApproved: true }))).toBe('COUNTED');
    expect(state(checkIn('24 08:58', { marks: ['OUTSIDE', 'NEW_PHONE'], phoneApproved: true }))).toBe('TO_CHECK OUTSIDE');
  });

  describe('PHOTO_MISSING', () => {
    const waiting = checkIn('24 08:58', { photo: 'WAITING', receivedAt: at('24 08:58:30') });

    it('at once when no photo was announced', () => {
      expect(state(checkIn('24 08:58', { photo: 'NONE' }))).toBe('TO_CHECK PHOTO_MISSING');
    });

    it('one day after the check-in arrived, and gone when the photo comes', () => {
      expect(state(waiting, { now: new Date(at('25 08:58:30').getTime() - 1) })).toBe('COUNTED');
      expect(state(waiting, { now: at('25 08:58:30') })).toBe('TO_CHECK PHOTO_MISSING');
      expect(state({ ...waiting, photo: 'HERE' }, { now: at('28 08:58') })).toBe('COUNTED');
    });

    it('counts from the arrival, not from the tap', () => {
      expect(state({ ...waiting, receivedAt: at('26 10:00') }, { now: at('27 09:59') })).toBe('COUNTED SENT_LATER');
    });

    it('not when the server does not keep the photo, such as after 6 months, and not when nobody had to check in by phone', () => {
      expect(show(checkIn('24 08:58', { photo: 'NOT_KEPT' }), { now: at('2027-08-01 00:00') })).toMatchObject({ state: 'COUNTED', marks: [], photo: 'NONE' });
      expect(state(checkIn('24 08:58', { photo: 'NONE', marks: ['NOT_BY_PHONE'] }))).toBe('TO_CHECK NOT_BY_PHONE');
    });
  });

  it('AFTER_TIME is to check', () => {
    expect(state(checkOut('24 23:00'), { afterTime: true })).toBe('TO_CHECK AFTER_TIME');
  });

  it('another face has to be looked at, and does not count once the check-in was refused for it', () => {
    expect(state(checkIn('24 08:58', { marks: ['FACE_DIFFERENT'] }))).toBe('TO_CHECK FACE_DIFFERENT');
    expect(state(checkIn('24 08:58', { marks: ['FACE_DIFFERENT'], refused: true }))).toBe('REFUSED FACE_DIFFERENT');
  });

  it('somebody without a registered face has to be looked at', () => {
    expect(state(checkIn('24 08:58', { marks: ['FACE_NOT_REGISTERED'] }))).toBe('TO_CHECK FACE_NOT_REGISTERED');
    expect(state(checkIn('24 08:58', { marks: ['FACE_NOT_REGISTERED'], refused: true }))).toBe('REFUSED FACE_NOT_REGISTERED');
  });

  it('a face that could not be compared is only a note', () => {
    expect(state(checkIn('24 08:58', { marks: ['FACE_NOT_CHECKED'] }))).toBe('COUNTED FACE_NOT_CHECKED');
    expect(state(checkIn('24 08:58', { marks: ['OUTSIDE', 'FACE_NOT_CHECKED'], receivedAt: at('24 09:58') }))).toBe('TO_CHECK OUTSIDE FACE_NOT_CHECKED SENT_LATER');
  });

  it('SENT_LATER is only a mark: more than one minute after the tap', () => {
    expect(state(checkIn('24 08:58', { receivedAt: at('24 08:59') }))).toBe('COUNTED');
    expect(state(checkIn('24 08:58', { receivedAt: at('24 08:59:00.001') }))).toBe('COUNTED SENT_LATER');
    expect(state(checkIn('24 08:58', { receivedAt: at('24 09:58'), marks: ['OUTSIDE'] }))).toBe('TO_CHECK OUTSIDE SENT_LATER');
  });

  it('refused, and what HR decides, comes before the marks; the marks stay', () => {
    const outside = { marks: ['OUTSIDE' as const] };
    expect(state(checkIn('24 08:58', { ...outside, refused: true }))).toBe('REFUSED OUTSIDE');
    expect(state(checkIn('24 08:58', { ...outside, ...accepted('24 10:00') }))).toBe('ACCEPTED OUTSIDE');
    expect(state(checkIn('24 08:58', { ...outside, refused: true, ...accepted('24 10:00') }))).toBe('ACCEPTED OUTSIDE');
    expect(state(checkIn('24 08:58', { ...outside, ...rejected('24 10:00') }))).toBe('REJECTED OUTSIDE');
  });

  it('counts, unless refused or rejected', () => {
    expect(counts(checkIn('24 08:58', { marks: ['FAKE_LOCATION'] }))).toBe(true);
    expect(counts(checkIn('24 08:58', { refused: true }))).toBe(false);
    expect(counts(checkIn('24 08:58', { refused: true, ...accepted('24 10:00') }))).toBe(true);
    expect(counts(checkIn('24 08:58', rejected('24 10:00')))).toBe(false);
  });

  it('shows the words of HR only when rejected', () => {
    expect(show(checkIn('24 08:58', rejected('24 10:00', 'You were on leave'))).reason).toBe('You were on leave');
    expect(show(checkIn('24 08:58', { decision: { state: 'ACCEPTED', at: NOW, reason: 'Fine', by: null } })).reason).toBeNull();
  });

  it('shows the distance only when refused, or to HR', () => {
    expect(show(checkIn('24 08:58', { marks: ['OUTSIDE'] })).distance).toBeNull();
    expect(show(checkIn('24 08:58', { refused: true })).distance).toBe(12);
    expect(show(checkIn('24 08:58'), { forHr: true }).distance).toBe(12);
  });

  it('tells only HR who decided, when and why', () => {
    const decision = { state: 'ACCEPTED' as const, at: NOW, reason: 'Was outside with a customer', by: 'HR person' };
    expect(show(checkIn('24 08:58', { decision }), { forHr: true }).decision).toEqual({ by: 'HR person', at: NOW.toISOString(), reason: 'Was outside with a customer' });
    expect(show(checkIn('24 08:58'), { forHr: true }).decision).toBeNull();
    expect(show(checkIn('24 08:58', { decision }))).not.toHaveProperty('decision');
  });
});
