#!/usr/bin/env node
/**
 * Made-up HR data for the demo company of seed-demo-data.mjs: twelve people in its three shops, shifts and a roster,
 * about 40 days of check-ins, leave with balances, and things that wait for a yes or no in Approvals. Also a login that
 * works only for HR: hr@softdigit-demo.test, with the demo password and a code to its mobile (the test code).
 *
 *   node scripts/seed-demo-data.mjs       # first: it makes the demo shops
 *   DATABASE_URL=... DEMO_USER_PASSWORD=... node scripts/seed-demo-hr.mjs
 *
 * The practice server runs it after every deploy (scripts/practice-server/deploy.sh).
 *
 * What HR can enter goes through the real API, signed in as that login. Prisma writes only what the API cannot be asked
 * for here, each time as the service does it that is named there:
 *   - the HR login: the way to it is a link in an email, which a test server does not send;
 *   - what comes from the HR app: joining it, its phones, the check-ins and what staff ask for. The server counts what
 *     they ask for (`preview`), and the API decides about the ones that are decided already.
 *
 * Safe to run again. What was made once is noted in system_settings (demo.hr_seed) and never made again, also when
 * somebody renamed, decided or removed it since. Only check-ins are added later: those of the demo people for the days
 * since the last run, and none on a day about which anybody has entered or asked anything.
 *
 * It runs only against an API and a database on this machine, on a test server (codes are not really sent), and only
 * in the company that has the demo shops. Nothing switches that off.
 */
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const API_URL = (process.env.API_URL ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const DATABASE_URL = process.env.DATABASE_URL ?? '';
const PASSWORD = process.env.DEMO_USER_PASSWORD ?? '';
/** The API whose packages and database client are used. On the practice server this file lies outside of it. */
const API_DIR = process.env.DEMO_API_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..');

function refuse(why) {
  console.error(`[demo-hr] Refusing: ${why}`);
  process.exit(1);
}
const isHere = (url) => {
  try {
    return ['127.0.0.1', 'localhost', '[::1]'].includes(new URL(url).hostname);
  } catch {
    return false;
  }
};
if (process.env.NODE_ENV === 'production') refuse('NODE_ENV is production.');
if (!isHere(API_URL)) refuse('the API is not on this machine.');
if (!isHere(DATABASE_URL)) refuse('DATABASE_URL is missing, or not a database on this machine.');
if (!PASSWORD) refuse('set DEMO_USER_PASSWORD, the password of the other demo logins.');

const require = createRequire(join(API_DIR, 'package.json'));
const { PrismaClient } = require('@prisma/client');
const { PrismaPg } = require('@prisma/adapter-pg');
const bcrypt = require('bcrypt');
// Times go to the database without their zone, so it has to be UTC (src/prisma/pg-adapter.ts). The rest as in prisma/seed.ts.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL, options: '-c timezone=UTC -c app.allow_unscoped_access=true' }) });

// ---------------------------------------------------------------- the people

const HR_EMAIL = 'hr@softdigit-demo.test';
/** No Indian mobile number begins with a zero, so these belong to nobody. */
const mobile = (nr) => `+910000000${nr}`;

// Near the middle of each city, not a real shop.
const SHOPS = {
  HQ: { number: 'HQ-001', latitude: 13.0405, longitude: 80.2337 },
  CHENNAI: { number: 'CHN-01', latitude: 13.0735, longitude: 80.269 },
  BENGALURU: { number: 'BLR-01', latitude: 12.975, longitude: 77.606 },
};
// Never more than 8 hours with a few minutes before and after: that would be extra time, which HR has to confirm.
const SHIFTS = {
  GENERAL: { name: 'General', starts: '09:30', ends: '18:00', restFrom: '13:30', restTo: '14:30', graceMinutes: 10 },
  MORNING: { name: 'Morning', starts: '08:00', ends: '16:00', restFrom: '12:00', restTo: '13:00', graceMinutes: 10 },
  EVENING: { name: 'Evening', starts: '13:00', ends: '21:00', restFrom: '17:00', restTo: '18:00', graceMinutes: 10 },
};
const DEPARTMENTS = { MANAGEMENT: 'Management', SALES: 'Sales', BILLING: 'Billing', STOCK: 'Stock room' };
/**
 * `off`: the weekly day off, 0 is Sunday. `joined`: so many days ago. Whoever has a `phone` uses the HR app. The four
 * managers have no login for it and need no check-in, so what their people ask for waits for HR.
 */
const PEOPLE = [
  { key: 'lakshmi', name: 'Lakshmi Narayanan', shop: 'HQ', department: 'MANAGEMENT', designation: 'Operations head', gender: 'Male', born: '1974-05-18', joined: 2950, pay: 85000, shift: 'GENERAL', off: 0, email: 'lakshmi.narayanan@softdigit-demo.test', address: 'Mylapore, Chennai' },
  { key: 'divya', name: 'Divya Krishnan', shop: 'HQ', department: 'MANAGEMENT', designation: 'Store manager', gender: 'Female', born: '1985-11-02', joined: 2100, pay: 48000, reportsTo: 'lakshmi', shift: 'GENERAL', off: 0, email: 'divya.krishnan@softdigit-demo.test' },
  { key: 'karthik', name: 'Karthik Subramaniam', shop: 'CHENNAI', department: 'MANAGEMENT', designation: 'Store manager', gender: 'Male', born: '1982-03-27', joined: 1750, pay: 46000, reportsTo: 'lakshmi', shift: 'GENERAL', off: 1, email: 'karthik.subramaniam@softdigit-demo.test' },
  { key: 'nandini', name: 'Nandini Gowda', shop: 'BENGALURU', department: 'MANAGEMENT', designation: 'Store manager', gender: 'Female', born: '1988-08-14', joined: 1300, pay: 47000, reportsTo: 'lakshmi', shift: 'GENERAL', off: 2, email: 'nandini.gowda@softdigit-demo.test' },
  { key: 'ramesh', name: 'Ramesh Babu', shop: 'HQ', department: 'BILLING', designation: 'Cashier', gender: 'Male', born: '1990-01-09', joined: 980, pay: 24000, reportsTo: 'divya', shift: 'GENERAL', off: 0, phone: 'Samsung Galaxy A15', address: 'Saidapet, Chennai', emergency: `Selvi (wife), ${mobile(201)}` },
  { key: 'fathima', name: 'Fathima Begum', shop: 'HQ', department: 'SALES', designation: 'Sales associate', gender: 'Female', born: '1996-06-21', joined: 640, pay: 21500, reportsTo: 'divya', shift: 'MORNING', off: 0, phone: 'Redmi 12C', emergency: `Abdul Rahim (father), ${mobile(202)}` },
  { key: 'suresh', name: 'Suresh Kumar', shop: 'HQ', department: 'STOCK', designation: 'Storekeeper', gender: 'Male', born: '1987-12-05', joined: 1500, pay: 23000, reportsTo: 'divya', shift: 'GENERAL', off: 0, phone: 'Vivo Y28' },
  { key: 'anitha', name: 'Anitha Selvam', shop: 'CHENNAI', department: 'BILLING', designation: 'Cashier', gender: 'Female', born: '1994-09-30', joined: 820, pay: 23500, reportsTo: 'karthik', shift: 'GENERAL', off: 1, phone: 'Realme C67', emergency: `Selvam (husband), ${mobile(203)}` },
  { key: 'vignesh', name: 'Vignesh Murugan', shop: 'CHENNAI', department: 'SALES', designation: 'Sales associate', gender: 'Male', born: '1998-02-17', joined: 450, pay: 20500, reportsTo: 'karthik', shift: 'EVENING', off: 2, phone: 'Moto G34' },
  { key: 'joseph', name: 'Joseph Antony', shop: 'CHENNAI', department: 'STOCK', designation: 'Stock assistant', gender: 'Male', born: '1992-07-11', joined: 1120, pay: 20000, reportsTo: 'karthik', shift: 'MORNING', off: 0, phone: 'Samsung Galaxy M14' },
  { key: 'pooja', name: 'Pooja Shetty', shop: 'BENGALURU', department: 'BILLING', designation: 'Cashier', gender: 'Female', born: '1995-04-25', joined: 560, pay: 24500, reportsTo: 'nandini', shift: 'GENERAL', off: 2, phone: 'OnePlus Nord CE 3', address: 'Jayanagar, Bengaluru' },
  { key: 'imran', name: 'Imran Pasha', shop: 'BENGALURU', department: 'SALES', designation: 'Sales associate', gender: 'Male', born: '1999-10-08', joined: 150, pay: 19500, reportsTo: 'nandini', shift: 'EVENING', off: 3, phone: 'Redmi 13C', type: 'CONTRACT' },
].map((person, index) => ({ ...person, code: `DEMO-${String(index + 1).padStart(2, '0')}`, mobile: mobile(101 + index) }));
const STAFF = PEOPLE.filter(({ phone }) => phone);

/** What waits in Approvals after the first run. */
const WAITING = { LEAVE: 3, PERMISSION: 2, CORRECTION: 3, CHECK_IN: 2, CHECK_OUT: 1, NEW_PHONE: 1 };

// ---------------------------------------------------------------- days and times, by the clocks of the company

const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
let timeZone = 'Asia/Kolkata';
let clock;
/** How far these clocks are ahead of UTC, as in src/common/utils/business-date.ts. */
function offsetAt(ms) {
  clock ??= new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
  const at = Object.fromEntries(clock.formatToParts(ms).map(({ type, value }) => [type, Number(value)]));
  return Date.UTC(at.year, at.month - 1, at.day, at.hour, at.minute, at.second) - Math.floor(ms / 1000) * 1000;
}
/** When the clocks show so many minutes after midnight on a day. */
function instant(day, minutes) {
  const shown = Date.parse(`${day}T00:00:00Z`) + minutes * MINUTE;
  return shown - offsetAt(shown - offsetAt(shown));
}
const localDay = (ms) => new Date(ms + offsetAt(ms)).toISOString().slice(0, 10);
/** A day as `@db.Date` columns hold it, and back. */
const dateOnly = (day) => new Date(`${day}T00:00:00Z`);
const dayOf = (date) => date.toISOString().slice(0, 10);
const addDays = (day, days) => dayOf(new Date(dateOnly(day).getTime() + days * DAY));
/** The first day that HR can still change. */
const firstOpenDay = (day) => dayOf(new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 2, 1)));
const toTime = (minutes) => `${String(Math.floor(minutes / 60) % 24).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
/** As the app sends it: 2026-12-24T08:58:03.120+05:30 */
function phoneTime(ms) {
  const ahead = offsetAt(ms) / MINUTE;
  return `${new Date(ms + ahead * MINUTE).toISOString().slice(0, -1)}${ahead < 0 ? '-' : '+'}${toTime(Math.abs(ahead))}`;
}

// ---------------------------------------------------------------- what was made already

const MARK = 'demo.hr_seed';
/** `day`: the day of the first run, from which its days are counted. `done`: each part that was made, with what it answered. */
let state;
let companyId;
const hash = (...parts) => createHash('sha256').update(['demo-hr', companyId, ...parts].join('|')).digest();
/** The same id every time, so that nothing is there twice. */
function idOf(...parts) {
  const bytes = hash(...parts).subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
/** The same number below `most` every time. */
const numberOf = (most, ...parts) => hash(...parts).readUInt32BE(0) % most;

const save = () => prisma.systemSetting.upsert({ where: { key: MARK }, create: { key: MARK, value: state }, update: { value: state } });
/** Each part only looks for what a run that stopped half way has made of it. Once it is done it is never done again. */
async function once(part, make) {
  if (part in state.done) return state.done[part];
  try {
    state.done[part] = (await make()) ?? true;
  } catch (error) {
    throw new Error(`${part}: ${error.message}`, { cause: error });
  }
  await save();
  console.log(`[demo-hr] + ${part}`);
  return state.done[part];
}

let token = '';
async function call(method, path, body) {
  const res = await fetch(`${API_URL}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = {}; }
  if (!res.ok) {
    const { message = text.slice(0, 300), details } = json.error ?? json;
    throw new Error(`${method} ${path} -> ${res.status}: ${Array.isArray(message) ? message.join('; ') : message}${details ? ` ${JSON.stringify(details)}` : ''}`);
  }
  return json.data ?? json;
}
/** Of an address that answers for each person or day, for one of them. */
async function callForOne(path, body) {
  const { results: [line] } = await call('POST', path, body);
  if (!line?.ok) throw new Error(`POST ${path}: ${line?.problem ?? 'no answer'}`);
  return line;
}

// ---------------------------------------------------------------- the company and the HR login

/** The company of the demo shops, known by their shop numbers and made-up addresses; or the one of the run before. */
async function findCompany() {
  if (!prisma.hrPunch) throw new Error('This release has no HR.');
  const { testMode } = await call('GET', '/auth/mobile/sign-in-options');
  if (testMode !== true) throw new Error('This is no test server: codes are really sent. Nothing was written.');
  // The same of the database, which can be another one than that of the API: the codes of a test server have these names (common/otp).
  const reallySent = await prisma.phoneVerification.count({ where: { provider: { notIn: ['dummy', 'none', 'whatsapp-test'] } } });
  if (reallySent) throw new Error('This is the database of a real server: codes were really sent from it. Nothing was written.');

  const found = (await prisma.systemSetting.findUnique({ where: { key: MARK } }))?.value;
  if (found) companyId = found.companyId;
  else {
    const shops = await prisma.shop.findMany({ where: { shopNumber: { in: ['CHN-01', 'BLR-01'] }, email: { in: ['chennai@softdigit-demo.test', 'bengaluru@softdigit-demo.test'] } }, select: { companyId: true } });
    if (shops.length !== 2 || !shops[0].companyId || shops[0].companyId !== shops[1].companyId) throw new Error('No company with the demo shops. Run seed-demo-data.mjs first. Nothing was written.');
    companyId = shops[0].companyId;
  }
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true, regionalSettings: { select: { timeZone: true } } } });
  if (!company) throw new Error('The demo company is not there any more. Nothing was written.');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: company.regionalSettings?.timeZone ?? timeZone });
    timeZone = company.regionalSettings?.timeZone ?? timeZone;
  } catch { /* The server takes India's clocks then too. */ }
  state = found ?? { companyId, day: localDay(Date.now()), finished: false, filledUntil: null, done: {} };
  console.log(`[demo-hr] ${company.companyName}, ${localDay(Date.now())}${found ? `, first run on ${state.day}` : ''}`);
}

const ownerLogin = async () => {
  const owner = await prisma.companyMembership.findFirst({ where: { companyId, status: 'ACTIVE', role: { name: 'OWNER' } }, orderBy: { joinedAt: 'asc' }, select: { userId: true } });
  if (!owner) throw new Error('The demo company has no Owner.');
  return owner.userId;
};
const staffRole = async () => (await prisma.role.findUniqueOrThrow({ where: { name: 'STAFF' }, select: { id: true } })).id;

/**
 * Through Prisma, as InviteService.accept makes it from the Owner's invitation (role STAFF, the HR mark, and a login proven
 * to be the person's own), and as MfaService.verifyPhoneEnrollment turns codes to a mobile on. A login that is there stays as it is.
 */
async function makeHrLogin(shopId) {
  const there = await prisma.user.findUnique({ where: { email: HR_EMAIL }, select: { id: true } });
  if (there) return there.id;
  const [passwordHash, roleId, ownerId] = [await bcrypt.hash(PASSWORD, 12), await staffRole(), await ownerLogin()];
  // Before the first check-ins. And a sign-in has to be newer than its two-step.
  const since = new Date(instant(addDays(state.day, -45), 10 * 60));
  return prisma.$transaction(async (tx) => {
    const { id } = await tx.user.create({
      data: {
        name: 'Harini Venkatesh', email: HR_EMAIL, passwordHash, roleId, shopId, createdById: ownerId, createdAt: since,
        passwordChangedAt: since, loginProvenAt: since, loginProvenFor: HR_EMAIL,
        mfaEnabled: true, mfaMethod: 'SMS', mfaEnrolledAt: since, mfaOwnSince: since, phoneE164: mobile(100), phoneVerifiedAt: since,
      },
      select: { id: true },
    });
    // The database has made the membership from the shop (sync_company_membership).
    await tx.companyMembership.update({ where: { userId_companyId: { userId: id, companyId } }, data: { isHr: true, invitedById: ownerId, joinedAt: since } });
    await tx.hrHistory.create({ data: { companyId, actorId: id, action: 'HR_JOINED', changes: [{ field: 'userId', to: id }], createdAt: since } });
    return id;
  });
}

async function signIn(hrId) {
  const first = await call('POST', '/auth/login', { email: HR_EMAIL, password: PASSWORD });
  if (!first.mfaRequired || !first.testCode) throw new Error(`${HR_EMAIL} has no two-step verification by mobile code any more.`);
  const { challengeToken, testCode: code } = first;
  if (!first.codeSent) {
    const seconds = first.sendRetryAfterSeconds ?? 60;
    if (seconds > 90) throw new Error(first.sendError);
    await sleep((seconds + 1) * 1000);
    await call('POST', '/auth/mfa/login/send', { challengeToken });
  }
  token = (await call('POST', '/auth/mfa/login/verify', { challengeToken, code, method: 'sms' })).accessToken;
  const me = await call('GET', '/auth/me');
  if (me.id !== hrId || me.companyId !== companyId) throw new Error('The API and the database are not of the same server.');
}

// ---------------------------------------------------------------- the roster, as the database has it now

const latest = (lines, day) => lines.filter(({ validFrom }) => !validFrom || dayOf(validFrom) <= day).sort((a, b) => (a.validFrom?.getTime() ?? 0) - (b.validFrom?.getTime() ?? 0)).at(-1);

/**
 * The shift of a person on a day, in the order of src/modules/hr-setup/roster-day.ts. Null where nobody checks in: on a day
 * off or a holiday, on leave that is approved or asked for, before the joining day or after the last one.
 */
async function loadRoster(employeeIds) {
  const where = { companyId, employeeId: { in: employeeIds } };
  const shift = { include: { versions: true } };
  const employees = await prisma.employee.findMany({ where: { companyId, id: { in: employeeIds } }, select: { id: true, shopId: true, joiningDate: true, exitDate: true, status: true, isActive: true } });
  const homes = await prisma.hrHomeShop.findMany({ where });
  const usual = await prisma.hrUsualShift.findMany({ where, include: { shift } });
  const own = await prisma.hrRosterDay.findMany({ where, include: { shift } });
  const holidays = await prisma.hrHoliday.findMany({ where: { companyId }, include: { shops: true } });
  const leave = await prisma.hrLeaveDay.findMany({ where, select: { employeeId: true, date: true } });
  const asked = await prisma.hrLeaveRequest.findMany({ where: { companyId, request: { employeeId: { in: employeeIds }, status: 'WAITING' } }, select: { firstDay: true, lastDay: true, request: { select: { employeeId: true } } } });
  const ways = await prisma.hrPersonCheckInRule.findMany({ where });
  const shops = await prisma.hrShopRules.findMany({ where: { companyId } });

  return (employeeId, day) => {
    const theirs = (lines) => lines.filter((line) => line.employeeId === employeeId);
    const person = employees.find(({ id }) => id === employeeId);
    const isHere = person?.isActive && person.status !== 'EXITED' && !(person.joiningDate && day < dayOf(person.joiningDate)) && !(person.exitDate && day > dayOf(person.exitDate));
    if (!isHere) return null;
    const shopId = (latest(theirs(homes), day) ?? person).shopId;
    if (holidays.some(({ date, allShops, shops: of }) => dayOf(date) === day && (allShops || of.some((one) => one.shopId === shopId)))) return null;
    if (theirs(leave).some(({ date }) => dayOf(date) === day)) return null;
    if (asked.some(({ firstDay, lastDay, request }) => request.employeeId === employeeId && day >= dayOf(firstDay) && day <= dayOf(lastDay))) return null;

    const set = theirs(own).find(({ date }) => dayOf(date) === day);
    const line = latest(theirs(usual), day);
    const given = set ? set.shift : line && !line.weeklyOffs.includes(dateOnly(day).getUTCDay()) ? line.shift : null;
    if (!given) return null;
    const { starts, ends } = latest(given.versions, day);
    const shop = shops.find((one) => one.shopId === shopId);
    const hasBegun = !!shop?.attendanceFrom && dayOf(shop.attendanceFrom) <= day;
    return { starts, ends: ends > starts ? ends : ends + 24 * 60, shop, checksIn: hasBegun && (latest(theirs(ways), day)?.way ?? 'PHONE') === 'PHONE' };
  };
}

// ---------------------------------------------------------------- check-ins

/** One degree of latitude in metres, on the earth of metresBetween in src/modules/attendance/punch.ts. */
const DEGREE = (6_371_000 * Math.PI) / 180;

/**
 * A check-in as PunchesService.store writes it for a tap that came at once, from the approved phone. Null while its time is
 * still to come. Without a picture: NOT_KEPT is what stays when the server has deleted one. NONE would make every one wait.
 */
function tap({ key, id: employeeId, deviceId }, { day, shift: { shop }, kind, minute, metres = 6 + numberOf(45, key, day, kind, 'metres') }) {
  const some = numberOf(1000, key, day, kind);
  const time = instant(day, minute) + (5 + (some % 50)) * 1000;
  const secondsAgo = 1 + (some % 30) / 10;
  const receivedAt = new Date(time + Math.round(secondsAgo * 1000));
  if (receivedAt.getTime() > Date.now()) return null;
  const [id, accuracy, hasPlace] = [idOf('tap', key, day, kind), 8 + (some % 12), shop.latitude !== null];
  const isOutside = hasPlace && metres - accuracy > shop.radius;
  return {
    punch: {
      id, companyId, employeeId, key: idOf('tap key', key, day, kind), kind, secondsAgo, timeSure: true, phoneTime: phoneTime(time), deviceId, time: new Date(time), receivedAt,
      refused: isOutside && shop.outside === 'REFUSE', marks: isOutside ? ['OUTSIDE'] : [], place: !hasPlace ? 'UNKNOWN' : isOutside ? 'OUTSIDE' : 'AT_SHOP',
      shopId: hasPlace ? shop.shopId : null, distance: hasPlace ? metres : null, photo: 'NOT_KEPT',
    },
    point: hasPlace && { punchId: id, companyId, receivedAt, latitude: Number(shop.latitude) + metres / DEGREE, longitude: Number(shop.longitude), accuracy, ageSeconds: 2 + (some % 5), mock: false },
  };
}

/** A day of work: mostly a little before or after the start, about one day in eight late. `special`: what the first run needs on it. */
function tapsOn(person, day, shift, special) {
  if (special === 'ABSENT') return [];
  const some = numberOf(1000, person.key, day);
  const late = special === 'LATE' ? 54 : some % 8 === 0 ? 14 + (some % 28) : (some % 16) - 9;
  return [
    tap(person, { day, shift, kind: 'IN', minute: shift.starts + late, ...(special === 'OUTSIDE' && { metres: 340 }) }),
    special === 'NO_CHECK_OUT' ? null : tap(person, { day, shift, kind: 'OUT', minute: shift.ends + (some % 11) }),
  ].filter(Boolean);
}

async function writeTaps(taps) {
  const { count } = await prisma.hrPunch.createMany({ data: taps.map(({ punch }) => punch), skipDuplicates: true });
  await prisma.hrPunchPoint.createMany({ data: taps.flatMap(({ point }) => point || []), skipDuplicates: true });
  return count;
}

/**
 * The check-ins since the last run, and the check-outs of its day. Without them everybody would be absent, and each such day
 * waits for HR. Somebody who cannot send check-ins now gets none, and nothing is added to a day that anybody has touched.
 */
async function fillUp() {
  const ids = state.done.people;
  const today = localDay(Date.now());
  const from = [state.filledUntil, firstOpenDay(today)].sort().at(-1);
  const employeeIds = STAFF.map(({ key }) => ids[key]);
  const phones = await prisma.staffPhone.findMany({
    where: { companyId, employeeId: { in: employeeIds }, state: 'APPROVED', forgottenAt: null, user: { isActive: true, memberships: { some: { companyId, status: 'ACTIVE' } } } }, select: { employeeId: true, deviceId: true },
  });
  const people = STAFF.flatMap(({ key }) => phones.filter(({ employeeId }) => employeeId === ids[key]).map(({ deviceId }) => ({ key, id: ids[key], deviceId })));

  const touched = new Set();
  const since = { companyId, employeeId: { in: employeeIds }, date: { gte: dateOnly(from) } };
  for (const rows of [
    await prisma.hrDayCorrection.findMany({ where: since }), await prisma.hrDayKept.findMany({ where: since }), await prisma.hrConfirmedEnd.findMany({ where: since }),
    await prisma.hrCorrectionRequest.findMany({ where: since }), await prisma.hrLockedDay.findMany({ where: { ...since, standing: true } }),
  ]) for (const { employeeId, date } of rows) touched.add(`${employeeId} ${dayOf(date)}`);
  const sent = await prisma.hrPunch.findMany({ where: { companyId, employeeId: { in: employeeIds }, time: { gte: new Date(instant(from, 0)) } }, select: { id: true, employeeId: true, kind: true, time: true, decisions: { select: { id: true }, take: 1 } } });
  for (const { id, employeeId, kind, time, decisions } of sent) {
    const day = localDay(time.getTime());
    const isOurs = id === idOf('tap', STAFF.find(({ key }) => ids[key] === employeeId).key, day, kind);
    if (!isOurs || decisions.length) touched.add(`${employeeId} ${day}`);
  }

  const shiftOn = await loadRoster(employeeIds);
  const taps = [];
  for (const person of people) {
    for (let day = from; day <= today; day = addDays(day, 1)) {
      const shift = touched.has(`${person.id} ${day}`) ? null : shiftOn(person.id, day);
      if (shift?.checksIn) taps.push(...tapsOn(person, day, shift));
    }
  }
  const added = await writeTaps(taps);
  state.filledUntil = today;
  await save();
  console.log(`[demo-hr] ${added} check-ins and check-outs added from ${from} to ${today}.`);
}

// ---------------------------------------------------------------- the first run

async function makePeople(shopIds, departments) {
  const ids = {};
  for (const { key, code, name, shop, department, designation, gender, born, joined, pay, reportsTo, type, email, address, emergency, mobile: phone } of PEOPLE) {
    const there = await prisma.employee.findUnique({ where: { companyId_employeeCode: { companyId, employeeCode: code } }, select: { id: true } });
    ids[key] = (there ?? (await call('POST', '/employees', {
      employeeCode: code, name, phone, email, gender, address, emergencyContact: emergency, dateOfBirth: born, joiningDate: addDays(state.day, -joined), departmentId: departments[department], designation,
      employmentType: type ?? 'FULL_TIME', shopId: shopIds[shop], reportsToId: reportsTo && ids[reportsTo], basicSalary: pay,
    }))).id;
  }
  return ids;
}

/** What each person has left when leave starts here. From the first day of a leave year on the days of the law come by themselves. */
async function setBalances(ids, types, isYearStart) {
  for (const [index, { key, joined }] of PEOPLE.entries()) {
    if (await prisma.hrLeaveLine.findFirst({ where: { companyId, employeeId: ids[key], kind: 'OPENING' }, select: { id: true } })) continue;
    const days = { EARNED: joined < 365 ? 0 : 4 + (index % 5) * 2, SICK: isYearStart ? 0 : 5 + (index % 4), CASUAL: isYearStart ? 0 : 4 + (index % 3) };
    await call('PUT', `/hr-leave/opening/${ids[key]}`, { days: Object.entries(days).map(([kind, number]) => ({ typeId: types[kind], days: number, was: null })) });
  }
}

/** Through Prisma, as StaffJoinService.join and StaffPhonesService.note write it when somebody joins the HR app with a text message. */
async function joinApp(ids, shopIds, hrId, start) {
  const roleId = await staffRole();
  const invitedAt = new Date(instant(addDays(start, -2), 11 * 60));
  const joinedAt = new Date(instant(addDays(start, -1), 18 * 60 + 20));
  for (const { key, name, shop, phone, mobile: phoneE164 } of STAFF) {
    const employeeId = ids[key];
    const there = await prisma.employee.findUniqueOrThrow({ where: { id: employeeId }, select: { userId: true, staffLogin: { select: { id: true } } } });
    if (there.userId || there.staffLogin) continue;
    // Nobody knows this password, and the address can get no mail (common/auth/no-email.ts).
    const passwordHash = await bcrypt.hash(randomBytes(32).toString('base64url'), 10);
    await prisma.$transaction(async (tx) => {
      const { id: userId } = await tx.user.create({
        data: { name, email: `${randomUUID()}@no-email.invalid`, passwordHash, roleId, onboardingStage: 'DONE', createdById: hrId, createdAt: joinedAt, phoneE164, phoneVerifiedAt: joinedAt }, select: { id: true },
      });
      await tx.companyMembership.create({ data: { userId, companyId, roleId, defaultShopId: shopIds[shop], invitedById: hrId, joinedAt, lastUsedAt: joinedAt } });
      await tx.employee.update({ where: { id: employeeId }, data: { userId } });
      await tx.staffLogin.create({ data: { companyId, employeeId, phoneE164, userId, invitedById: hrId, invitedAt, expiresAt: new Date(invitedAt.getTime() + 3 * DAY), joinedAt, joinedBy: 'SMS' } });
      await tx.staffPhone.create({ data: { companyId, employeeId, userId, deviceId: idOf('phone', key), deviceName: phone, appVersion: '1.0.0', state: 'APPROVED', firstSeenAt: joinedAt, lastSeenAt: new Date() } });
      const line = { companyId, employeeId, changes: [] };
      await tx.hrHistory.createMany({ data: [
        { ...line, actorId: hrId, action: 'LOGIN_INVITED', createdAt: invitedAt }, { ...line, actorId: userId, action: 'LOGIN_JOINED', createdAt: joinedAt }, { ...line, actorId: userId, action: 'PHONE_NEW', createdAt: joinedAt },
      ] });
    });
  }
}

/**
 * Which day each thing is on, kept so that a run that goes on later takes the same ones. Everything is on a day of work of its
 * own, because a day waits for one thing only. Null where attendance has not begun long enough ago: then that one is left out.
 */
async function choosePlan(ids, leaveFrom) {
  const shiftOn = await loadRoster(Object.values(ids));
  /** So many days of work before the first run, or after it. */
  const find = (key, count) => {
    const step = Math.sign(count);
    let left = Math.abs(count);
    for (let day = addDays(state.day, step), tries = 0; tries < 90; day = addDays(day, step), tries += 1) {
      const shift = shiftOn(ids[key], day);
      if (step < 0 && shift && !shift.checksIn) return null;
      if (shift && (left -= 1) === 0) return day;
    }
    return null;
  };
  const sick = find('suresh', -7);
  return {
    // Waiting: about the last days, which staff can still ask about (CORRECTION_DAYS).
    forgotAll: find('suresh', -2), cameLate: find('ramesh', -3), noCheckOut: find('fathima', -1),
    outside: [find('joseph', -1), find('imran', -2)], closedByItself: find('pooja', -2),
    // Decided already.
    fixedCheckOut: find('anitha', -4), saidLate: find('vignesh', -4), outsideBefore: find('imran', -9), closedBefore: find('pooja', -11),
    absent: { anitha: find('anitha', -9), joseph: find('joseph', -12), ramesh: find('ramesh', -14), imran: find('imran', -15) },
    sick: sick && sick >= leaveFrom ? sick : null,
    // Still to come.
    wedding: [find('anitha', 4), find('anitha', 5)], trip: [3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20].map((count) => find('ramesh', count)),
    houseWarming: find('joseph', 8), longWeekend: [find('pooja', 6), find('pooja', 9)],
    school: find('pooja', 2), hospital: find('imran', 1), bank: find('vignesh', 2), shopping: find('fathima', 3),
    evenings: [find('joseph', 1), find('joseph', 2)], dayOff: find('suresh', 4),
  };
}

/** Every day from the first day of attendance to the first run. */
async function writeFirstTaps(ids, plan, start) {
  const specials = new Map([
    ['suresh', plan.forgotAll, 'ABSENT'], ...Object.entries(plan.absent).map(([key, day]) => [key, day, 'ABSENT']),
    ['ramesh', plan.cameLate, 'LATE'], ['vignesh', plan.saidLate, 'LATE'],
    ['fathima', plan.noCheckOut, 'NO_CHECK_OUT'], ['anitha', plan.fixedCheckOut, 'NO_CHECK_OUT'], ['pooja', plan.closedByItself, 'NO_CHECK_OUT'], ['pooja', plan.closedBefore, 'NO_CHECK_OUT'],
    ['joseph', plan.outside[0], 'OUTSIDE'], ['imran', plan.outside[1], 'OUTSIDE'], ['imran', plan.outsideBefore, 'OUTSIDE'],
  ].map(([key, day, special]) => [`${key} ${day}`, special]));
  const shiftOn = await loadRoster(STAFF.map(({ key }) => ids[key]));
  const taps = [];
  for (const { key } of STAFF) {
    const person = { key, id: ids[key], deviceId: idOf('phone', key) };
    for (let day = start; day <= state.day; day = addDays(day, 1)) {
      const shift = shiftOn(person.id, day);
      if (shift?.checksIn) taps.push(...tapsOn(person, day, shift, specials.get(`${key} ${day}`)));
    }
  }
  return writeTaps(taps);
}

// What staff ask for in the HR app is written through Prisma: HR can only send it for them, and then it waits for the Owner.

/** `waits`: who has it. `rules`: what the company has chosen, which a request keeps. */
let waits;
let rules;
/** As addRequests in src/modules/hr-leave/request-store.ts writes what a person sent just now, with the rows of its kind. */
async function ask(key, { employeeId, kind, reason, minutesAgo, before }, writeDetail) {
  const id = idOf('request', key);
  const at = new Date(Date.now() - minutesAgo * MINUTE);
  const entry = { companyId, employeeId, key: idOf('request key', key), reason, askedAt: at };
  await prisma.$transaction(async (tx) => {
    await tx.hrRequest.create({ data: { id, ...entry, kind, status: 'WAITING', receivedAt: at, path: rules[`DECIDES_${kind}`], unanswered: rules.UNANSWERED, waitingSince: at, ...waits } });
    await tx.hrRequestStep.create({ data: { companyId, requestId: id, kind: 'SENT', at, waitsAs: waits.waitingAs, waitsForId: waits.approverId, ...(before && { before }) } });
    await writeDetail(tx, id, entry);
  });
}
const isAsked = async (key) => (await prisma.hrRequest.count({ where: { id: idOf('request', key) } })) > 0;

/** `lastDays`: the first of them that fits is the last day of the leave. The server counts what it would take. */
async function askLeave(key, { employeeId, typeId, from, lastDays, fits = () => true, ...sent }) {
  if (!from || (await isAsked(key))) return;
  for (const to of lastDays.filter(Boolean)) {
    const { count: { days, unpaidDays } } = await callForOne('/hr-leave/requests', { employeeIds: [employeeId], typeId, from, to, part: 'WHOLE', as: 'FILED', preview: true });
    if (!fits({ days, unpaidDays })) continue;
    return ask(key, { ...sent, employeeId, kind: 'LEAVE', before: { from, to, part: 'WHOLE', days, unpaidDays } }, (tx, requestId) =>
      tx.hrLeaveRequest.create({ data: { requestId, companyId, typeId, firstDay: dateOnly(from), lastDay: dateOnly(to), part: 'WHOLE', notEnough: rules.NOT_ENOUGH_LEAVE } }));
  }
  throw new Error(`no days fit for the leave "${key}"`);
}

/** `times`: from and to in minutes after midnight, by the shift of the day. */
async function askPermission(key, { employeeId, date, times, ...sent }) {
  if (!date || (await isAsked(key))) return;
  const shift = (await loadRoster([employeeId]))(employeeId, date);
  if (!shift) return;
  const [fromMinute, toMinute] = times(shift);
  const [from, to] = [toTime(fromMinute), toTime(toMinute)];
  const { count: { minutes, longestMinutes, perMonth, over } } = await call('POST', '/hr-permission', { employeeId, date, from, to, as: 'FILED', preview: true });
  const unpaidMinutes = over?.minutes ?? 0;
  await ask(key, { ...sent, employeeId, kind: 'PERMISSION', before: { date, from, to, minutes, unpaidMinutes } }, (tx, requestId) =>
    tx.hrPermissionRequest.create({ data: { requestId, companyId, date: dateOnly(date), fromMinute, toMinute, longestMinutes, perMonth, paidMinutes: minutes - unpaidMinutes, unpaidMinutes, monthUsed: over?.why === 'MONTH_USED' } }));
}

/** As MyCorrectionsService.ask. `times`: what the person types, in minutes after midnight. */
async function askCorrection(key, { employeeId, date, times, ...sent }) {
  if (!date || (await isAsked(key))) return;
  const shift = (await loadRoster([employeeId]))(employeeId, date);
  if (!shift) return;
  const { day } = await call('GET', `/attendance/people/${employeeId}/${date}`);
  const { checkIn, checkOut } = times(shift);
  const asked = (minute) => (minute === undefined ? null : new Date(instant(date, minute)));
  const recorded = (time) => time && new Date(time);
  await ask(key, { ...sent, employeeId, kind: 'CORRECTION' }, (tx, id, entry) =>
    tx.hrCorrectionRequest.create({ data: {
      id, ...entry, date: dateOnly(date), checkIn: asked(checkIn), checkOut: asked(checkOut),
      recordedCheckIn: recorded(day.checkIn), recordedCheckOut: recorded(day.checkOut), recordedClosedAt: recorded(day.closedAt),
    } }));
}

/** By HR through the API, which writes the days of leave, the corrected day and the history. */
async function decide(key, decision, comment) {
  const request = await prisma.hrRequest.findUnique({ where: { id: idOf('request', key) }, select: { id: true, kind: true, status: true, steps: { where: { kind: 'SENT' }, select: { before: true } } } });
  if (request?.status !== 'WAITING') return;
  const { days, minutes, unpaidDays, unpaidMinutes } = request.steps[0].before ?? {};
  const seen = { LEAVE: { days, unpaidDays }, PERMISSION: { minutes, unpaidMinutes } }[request.kind];
  await callForOne('/hr-approvals/requests/decide', { requests: [{ id: request.id, ...(seen && { seen }) }], decision, ...(comment && { comment }) });
}

async function firstRun() {
  const shops = await prisma.shop.findMany({ where: { companyId, shopNumber: { in: Object.values(SHOPS).map(({ number }) => number) } }, select: { id: true, shopNumber: true } });
  const shopIds = Object.fromEntries(Object.entries(SHOPS).map(([key, { number }]) => [key, shops.find(({ shopNumber }) => shopNumber === number)?.id]));
  const missing = Object.keys(SHOPS).filter((key) => !shopIds[key]);
  if (missing.length) throw new Error(`the shops ${missing.join(', ')} are not there. Run seed-demo-data.mjs first.`);

  const hrId = await once('HR login', () => makeHrLogin(shopIds.HQ));
  await signIn(hrId);
  const today = localDay(Date.now());

  const readSettings = async () => Object.fromEntries((await call('GET', '/hr-settings')).map(({ key, now }) => [key, now.value]));
  const set = (key, value, reason) => call('POST', `/hr-settings/${key}`, { value, from: today, reason });
  rules = await readSettings();
  // Otherwise every request without a manager in the app would wait for the Owner.
  await once('contact for HR', async () => { if (!rules.HR_CONTACT) await set('HR_CONTACT', hrId, 'Harini looks after HR for every shop'); });
  const isYearStart = (day) => Number(day.slice(5, 7)) === (rules.LEAVE_YEAR_START ?? 1);
  const leaveFrom = await once('first day of leave', async () => {
    if (rules.LEAVE_FROM) return rules.LEAVE_FROM;
    // Last month, but not before this leave year: HR would have to close the old one first.
    const day = isYearStart(today) ? `${today.slice(0, 8)}01` : firstOpenDay(today);
    await set('LEAVE_FROM', day, 'Leave is kept here from now on');
    return day;
  });
  rules = await readSettings();
  const contact = (await call('GET', '/hr-settings/contacts')).find(({ userId }) => userId === rules.HR_CONTACT);
  waits = contact?.role === 'HR' ? { waitingAs: 'HR', approverId: contact.userId } : { waitingAs: 'OWNER', approverId: null };

  const departments = await once('departments', async () => {
    const there = await call('GET', '/employees/departments');
    const ids = {};
    for (const [key, name] of Object.entries(DEPARTMENTS)) ids[key] = (there.find((one) => one.name === name) ?? (await call('POST', '/employees/departments', { name }))).id;
    return ids;
  });
  const ids = await once('people', () => makePeople(shopIds, departments));

  // About 40 days, as far back as HR can still enter something.
  const start = await once('attendance from', () => [addDays(state.day, -40), firstOpenDay(today)].sort().at(-1));
  await once('shops with attendance', async () => {
    for (const shop of await call('GET', '/hr-shops')) {
      const [, place] = Object.entries(SHOPS).find(([key]) => shopIds[key] === shop.id) ?? [];
      // Somebody has switched it on already, or it is no demo shop.
      if (!place || shop.attendanceFrom !== null) continue;
      const { latitude, longitude } = shop.latitude === null ? place : shop;
      await call('PUT', `/hr-shops/${shop.id}`, { latitude, longitude, radius: shop.radius, outside: shop.outside, noLocation: shop.noLocation, attendanceFrom: start });
    }
  });
  const shiftIds = await once('shifts', async () => {
    const there = (await call('GET', '/shifts')).filter(({ archived }) => !archived);
    const made = {};
    for (const [key, shift] of Object.entries(SHIFTS)) made[key] = (there.find(({ name }) => name === shift.name) ?? (await call('POST', '/shifts', shift))).id;
    return made;
  });
  await once('weekly roster', async () => {
    for (const { key, shift, off } of PEOPLE) await call('POST', '/roster/usual', { employeeIds: [ids[key]], from: start, shiftId: shiftIds[shift], weeklyOffs: [off], reason: 'The roster as it was on paper' });
  });
  await once('managers without check-in', async () => {
    for (const { key, phone } of PEOPLE) if (!phone) await call('POST', `/check-in-rules/${ids[key]}`, { way: 'NOT_NEEDED', shopIds: [], outside: false, from: start, reason: 'Managers go between the shops' });
  });
  const types = await once('leave types', async () => Object.fromEntries((await call('GET', '/hr-leave/types')).filter(({ archived }) => !archived).map(({ kind, id }) => [kind, id])));
  await once('leave balances', () => setBalances(ids, types, isYearStart(leaveFrom)));
  await once('logins for the HR app', () => joinApp(ids, shopIds, hrId, start));
  const plan = await once('plan', () => choosePlan(ids, leaveFrom));

  await once('roster changes', async () => {
    for (const day of plan.evenings.filter(Boolean)) await call('POST', '/roster/days', { employeeIds: [ids.joseph], from: day, to: day, change: 'SHIFT', shiftId: shiftIds.EVENING });
    if (plan.dayOff) await call('POST', '/roster/days', { employeeIds: [ids.suresh], from: plan.dayOff, to: plan.dayOff, change: 'OFF' });
  });
  // Before the check-ins: whoever is on leave sends none.
  await once('recorded leave', async () => {
    if (plan.sick) await callForOne('/hr-leave/requests', { key: idOf('recorded', 'sick'), employeeIds: [ids.suresh], typeId: types.SICK, from: plan.sick, to: plan.sick, part: 'WHOLE', as: 'RECORDED', reason: 'Called in the morning: fever' });
  });
  await once('check-ins', () => writeFirstTaps(ids, plan, start));

  await once('days that HR settled', async () => {
    for (const [key, date] of Object.entries(plan.absent)) {
      if (!date || (await prisma.hrDayCorrection.count({ where: { companyId, employeeId: ids[key], date: dateOnly(date), undoneAt: null } }))) continue;
      await callForOne('/attendance/corrections', { days: [{ employeeId: ids[key], date }], change: { kind: 'RESULT', first: 'ABSENT', second: 'ABSENT' }, reason: 'Did not come and did not call', preview: false });
    }
    if (plan.outsideBefore) await callForOne('/attendance/punches/decide', { ids: [idOf('tap', 'imran', plan.outsideBefore, 'IN')], verdict: 'ACCEPTED', reason: 'Was at the supplier for a pickup' });
    if (plan.closedBefore) {
      const { day: { closedAt } } = await call('GET', `/attendance/people/${ids.pooja}/${plan.closedBefore}`);
      if (closedAt) await callForOne('/attendance/ends/confirm', { days: [{ employeeId: ids.pooja, date: plan.closedBefore, time: closedAt }] });
    }
  });
  // So that the leave he asks for is paid only in part.
  await once('casual leave of Ramesh', async () => {
    const { balances } = await call('GET', `/hr-leave/balances/${ids.ramesh}`);
    const { left } = balances.find(({ typeId }) => typeId === types.CASUAL);
    if (left > 1) await call('POST', `/hr-leave/balances/${ids.ramesh}/lines`, { key: idOf('line', 'casual'), typeId: types.CASUAL, days: 1 - left, day: today, reason: 'Taken before leave was kept here' });
  });

  await once('requests', async () => {
    // Waiting.
    await askLeave('wedding', { employeeId: ids.anitha, typeId: types.CASUAL, from: plan.wedding[0], lastDays: [plan.wedding[1]], reason: 'My cousin gets married in Madurai', minutesAgo: 190 });
    await askLeave('temple', { employeeId: ids.vignesh, typeId: types.EARNED, from: plan.wedding[0], lastDays: [plan.wedding[1]], reason: 'Temple festival in my village', minutesAgo: 140 });
    await askLeave('trip', { employeeId: ids.ramesh, typeId: types.CASUAL, from: plan.trip[0], lastDays: plan.trip.slice(2), fits: ({ days, unpaidDays }) => unpaidDays > 0 && unpaidDays < days, reason: 'I have to go home to see my parents', minutesAgo: 95 });
    await askPermission('school', { employeeId: ids.pooja, date: plan.school, times: ({ ends }) => [ends - 120, ends], reason: 'Parents meeting at the school', minutesAgo: 120 });
    await askPermission('hospital', { employeeId: ids.imran, date: plan.hospital, times: ({ ends }) => [ends - 180, ends], reason: 'I take my father to the hospital', minutesAgo: 60 });
    await askCorrection('forgot all', { employeeId: ids.suresh, date: plan.forgotAll, times: ({ starts, ends }) => ({ checkIn: starts, checkOut: ends }), reason: 'I worked the whole day, my phone was being repaired', minutesAgo: 80 });
    await askCorrection('came late', { employeeId: ids.ramesh, date: plan.cameLate, times: ({ starts }) => ({ checkIn: starts + 1 }), reason: 'I was on time but had no internet at the counter', minutesAgo: 45 });
    await askCorrection('no check-out', { employeeId: ids.fathima, date: plan.noCheckOut, times: ({ ends }) => ({ checkOut: ends + 10 }), reason: 'I forgot to check out', minutesAgo: 25 });
    // To be decided below.
    await askLeave('house-warming', { employeeId: ids.joseph, typeId: types.CASUAL, from: plan.houseWarming, lastDays: [plan.houseWarming], reason: 'House-warming of my brother', minutesAgo: 230 });
    await askLeave('long weekend', { employeeId: ids.pooja, typeId: types.EARNED, from: plan.longWeekend[0], lastDays: [plan.longWeekend[1]], reason: 'Trip to Coorg with friends', minutesAgo: 225 });
    await askPermission('bank', { employeeId: ids.vignesh, date: plan.bank, times: ({ starts }) => [starts, starts + 60], reason: 'I have to sign papers at the bank', minutesAgo: 220 });
    await askPermission('shopping', { employeeId: ids.fathima, date: plan.shopping, times: ({ starts }) => [starts + 60, starts + 180], reason: 'Shopping for the festival', minutesAgo: 215 });
    await askCorrection('fixed check-out', { employeeId: ids.anitha, date: plan.fixedCheckOut, times: ({ ends }) => ({ checkOut: ends + 5 }), reason: 'The battery was empty in the evening', minutesAgo: 210 });
    await askCorrection('said late', { employeeId: ids.vignesh, date: plan.saidLate, times: ({ starts }) => ({ checkIn: starts }), reason: 'I was there at the start', minutesAgo: 205 });
  });
  await once('answers of HR', async () => {
    await decide('house-warming', 'APPROVED');
    await decide('long weekend', 'REJECTED', 'The quarterly stock count is in that week. Please choose other days.');
    await decide('bank', 'APPROVED');
    await decide('shopping', 'REJECTED', 'Please do this after your shift.');
    await decide('fixed check-out', 'APPROVED');
    await decide('said late', 'REJECTED', 'Your manager says you came almost an hour after the start.');
  });
  // Through Prisma, as StaffPhonesService.note writes another phone of somebody who has one. It has sent no check-ins yet.
  await once('new phone', async () => {
    const { userId } = await prisma.employee.findUniqueOrThrow({ where: { id: ids.fathima }, select: { userId: true } });
    const firstSeenAt = new Date(instant(addDays(state.day, -1), 20 * 60 + 15));
    const phone = { companyId, employeeId: ids.fathima, deviceId: idOf('new phone', 'fathima') };
    await prisma.$transaction(async (tx) => {
      const { count } = await tx.staffPhone.createMany({ data: [{ ...phone, userId, deviceName: 'Samsung Galaxy A25', appVersion: '1.0.0', state: 'WAITING', firstSeenAt, lastSeenAt: firstSeenAt }], skipDuplicates: true });
      if (count) await tx.hrHistory.create({ data: { companyId, employeeId: ids.fathima, actorId: userId, action: 'PHONE_NEW', changes: [], createdAt: firstSeenAt } });
    });
  });

  state.filledUntil = state.day;
  state.finished = true;
  await save();
}

/** The one proof that the days and the requests are read as they were meant. */
async function checkApprovals() {
  const { kinds, withManagers } = await call('GET', '/hr-approvals/counts');
  const found = Object.fromEntries(Object.entries(kinds).filter(([kind, count]) => count > 0 || WAITING[kind]));
  console.log(`[demo-hr] Waiting in Approvals: ${JSON.stringify(found)}, with managers ${withManagers}.`);
  const other = Object.entries(found).filter(([kind, count]) => count !== (WAITING[kind] ?? 0)).map(([kind, count]) => `${kind} ${count}, not ${WAITING[kind] ?? 0}`);
  if (other.length) console.warn(`[demo-hr] ! Other than meant: ${other.join('; ')}.`);
}

async function main() {
  await findCompany();
  const isFirst = !state.finished;
  if (isFirst) await firstRun();
  await fillUp();
  if (isFirst) await checkApprovals();
  console.log(`[demo-hr] Done. ${HR_EMAIL} opens HR with the demo password and the test code.`);
}

main()
  .catch((error) => {
    console.error(`[demo-hr] Stopped: ${error.message}`);
    console.error('[demo-hr] Run it again after fixing the cause: it goes on where it stopped.');
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
