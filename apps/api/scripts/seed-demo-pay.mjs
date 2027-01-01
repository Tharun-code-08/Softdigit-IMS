#!/usr/bin/env node
/**
 * Made-up payroll for the twelve people of seed-demo-hr.mjs: parts of pay and salaries, what the new payroll needs before
 * its start, the start, one month that is paid, and the month before this one, sent for review and waiting for the Owner.
 * Also a change of pay and one of a bank account that wait for the Owner's yes, an open advance, and one hidden pay.
 *
 *   node scripts/seed-demo-hr.mjs         # first: it makes the people and the HR login
 *   npm run build                         # the Owner's steps use the built services
 *   DATABASE_URL=... DEMO_USER_PASSWORD=... node scripts/seed-demo-pay.mjs
 *
 * The practice server runs it after every deploy (scripts/practice-server/deploy.sh).
 *
 * What HR may do goes through the real API, signed in as the HR login. What only the Owner may do cannot: the Owner's sign-in
 * is nobody's but the Owner's. The services of the API do it here in this process, with every check and every row of theirs:
 * PaySetupService.start, HiddenPayService.set, PayrollService.approve, and HrSettingsService.set for PAYROLL_APPROVAL.
 * Prisma only reads here, and writes the note below.
 *
 * Safe to run again. What was made is noted in system_settings (demo.pay_seed) and never made again. A step that is refused
 * says why, is left out with whatever needs it, and is tried again next time, but only while nobody else has done anything in
 * payroll. Where somebody has started payroll by hand nothing is made at all.
 *
 * It runs only against an API and a database on this machine, on a test server (codes are not really sent), and only in
 * the company of the HR data. Nothing switches that off.
 */
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { parseEnv } from 'node:util';

const API_URL = (process.env.API_URL ?? 'http://127.0.0.1:3000/api/v1').replace(/\/$/, '');
const DATABASE_URL = process.env.DATABASE_URL ?? '';
const PASSWORD = process.env.DEMO_USER_PASSWORD ?? '';
/** The API whose packages, database client and built services are used. On the practice server this file lies outside of it. */
const API_DIR = process.env.DEMO_API_DIR ?? join(dirname(fileURLToPath(import.meta.url)), '..');

function refuse(why) {
  console.error(`[demo-pay] Refusing: ${why}`);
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
// As in seed-demo-hr.mjs.
const prisma = new PrismaClient({ adapter: new PrismaPg({ connectionString: DATABASE_URL, options: '-c timezone=UTC -c app.allow_unscoped_access=true' }) });

// ---------------------------------------------------------------- what is made

const HR_EMAIL = 'hr@softdigit-demo.test';
const HR_MARK = 'demo.hr_seed';
const MARK = 'demo.pay_seed';

const PARTS = {
  BASIC: { code: 'BASIC', name: 'Basic and dearness allowance', type: 'EARNING', kind: 'BASIC', wageGroup: 'FULL' },
  RENT: { code: 'HRA', name: 'House rent', type: 'EARNING', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' },
  SPECIAL: { code: 'SPECIAL', name: 'Special allowance', type: 'EARNING', kind: 'SPECIAL', wageGroup: 'ALLOWANCE' },
  COMMISSION: { code: 'COMMISSION', name: 'Sales commission', type: 'EARNING', kind: 'COMMISSION', wageGroup: 'ALLOWANCE' },
  SOCIETY: { code: 'SOCIETY', name: 'Co-operative society', type: 'DEDUCTION', kind: 'COOPERATIVE' },
};
/**
 * What a month of each person is made of; the sums are those of the HR data. Allowances are never more than half of it, so only
 * the basic pay counts for PF and ESI. That of the four managers is above the ESI limit of 21,000, and that of Lakshmi alone
 * above the PF ceiling of 25,000.
 */
const SALARIES = {
  lakshmi: { BASIC: 42500, RENT: 21250, SPECIAL: 21250 },
  divya: { BASIC: 24000, RENT: 12000, SPECIAL: 12000 },
  karthik: { BASIC: 23000, RENT: 11500, SPECIAL: 11500 },
  nandini: { BASIC: 23500, RENT: 11750, SPECIAL: 11750 },
  ramesh: { BASIC: 13500, RENT: 6000, SPECIAL: 4500, SOCIETY: 500 },
  fathima: { BASIC: 12000, RENT: 5500, SPECIAL: 4000 },
  suresh: { BASIC: 13000, RENT: 5500, SPECIAL: 4500, SOCIETY: 500 },
  anitha: { BASIC: 13000, RENT: 6000, SPECIAL: 4500 },
  vignesh: { BASIC: 11500, RENT: 5000, SPECIAL: 4000 },
  joseph: { BASIC: 11000, RENT: 5000, SPECIAL: 4000 },
  pooja: { BASIC: 14000, RENT: 6000, SPECIAL: 4500 },
  imran: { BASIC: 10500, RENT: 5000, SPECIAL: 4000 },
};
/** What the numbers of a person end with: 01 to 12. */
const numberOf = (key) => String(Object.keys(SALARIES).indexOf(key) + 1).padStart(2, '0');

const HIDDEN = 'nandini';
const WITHOUT_ACCOUNT = 'imran';
const BY_UPI = 'joseph';
/** No bank has codes that begin so. */
const IFSC = ['DEMO0000001', 'DEMO0000002'];

const REGISTRATION = { pf: { code: 'TNMAS0000000000', since: '2024-04-01' }, esi: { code: '51000000000000999', since: '2024-04-01' } };
/** The amounts themselves come from the server, which has those of the law. */
const PLACES = {
  CHENNAI: { kind: 'CHENNAI', name: 'Chennai', document: 'Notice of the corporation of 30 December 2024', documentDate: '2024-12-30' },
  HOSUR: { kind: 'TOWN', name: 'Hosur', document: 'Tamil Nadu Urban Local Bodies Rules 2023', documentDate: '2023-04-12' },
};
const SHOP_NUMBERS = { HQ: 'HQ-001', BENGALURU: 'BLR-01' };

const ADVANCE = { key: 'suresh', amount: '12000', monthlyCut: '3000', reason: 'School fees of his daughter' };
/** Before this month the new payroll makes no run (FIRST_PAY_MONTH in src/modules/payroll/pay-months.ts). */
const FIRST_PAY_MONTH = '2026-10';

// ---------------------------------------------------------------- days and months, by the clocks of the company

const MINUTE = 60_000;
let timeZone = 'Asia/Kolkata';
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const dayOf = (date) => date.toISOString().slice(0, 10);
/** Months are texts such as 2026-12, which compare in the right order. */
const monthsLater = (month, count) => dayOf(new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1 + count, 1))).slice(0, 7);
/** The month with which the tax year of a month begins, and the first day of its half-year. */
const taxYearOf = (month) => `${Number(month.slice(0, 4)) - (month.slice(5, 7) < '04' ? 1 : 0)}-04`;
const halfYearOf = (month) => { const [first, second] = [taxYearOf(month), monthsLater(taxYearOf(month), 6)]; return `${month < second ? first : second}-01`; };

// ---------------------------------------------------------------- what was made already

/**
 * `first`: the first month of the new payroll. `earlier`: the month that is paid, null when there is none. `month`: the one that
 * waits for the Owner. `done`: each step that was made. `endedAt`: when the last run of this file ended; null: it was cut off.
 */
let state;
let companyId;
let ownerId;
/** The ids of the people of the HR data. */
let people;
/** The same id every time, so that nothing is there twice. */
function idOf(...parts) {
  const bytes = createHash('sha256').update(['demo-pay', companyId, ...parts].join('|')).digest().subarray(0, 16);
  bytes[6] = (bytes[6] & 0x0f) | 0x50;
  bytes[8] = (bytes[8] & 0x3f) | 0x80;
  return bytes.toString('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12})$/, '$1-$2-$3-$4-$5');
}
const save = () => prisma.systemSetting.upsert({ where: { key: MARK }, create: { key: MARK, value: state }, update: { value: state } });

/** What a refusal says, of the API or of a service, with what is open. */
function textOf(error) {
  const { message, details } = error.getResponse?.() ?? error;
  const points = details?.open ?? details?.mustFix ?? [];
  return [message ?? error.message, ...points.map(({ name, text }) => (name ? `${name}: ${text}` : text))].join(' ');
}

/** `make` answers what to say, and what later steps need. A refusal leaves out this step and those that need it, and nothing else. */
async function step(part, needs, make) {
  if (part in state.done) return;
  const missing = needs.find((one) => !(one in state.done));
  try {
    if (missing) throw new Error(`it needs "${missing}"`);
    const { said, ...made } = await make();
    state.done[part] = made;
    await save();
    console.log(`[demo-pay] + ${part}: ${said}.`);
  } catch (error) {
    state.left.push(part);
    console.warn(`[demo-pay] - ${part}: left out, because ${textOf(error)}`);
  }
}

/** One after the other. Whoever is refused stops nobody else. Answers how many were made, and the others in words. */
async function forEach(list, work) {
  const left = [];
  let made = 0;
  for (const one of list) {
    try {
      if ((await work(one)) !== false) made += 1;
    } catch (error) {
      left.push(`${one.name}, because ${textOf(error)}`);
    }
  }
  if (left.length && !made) throw new Error(left.join('; '));
  return { made, but: left.length ? `; not for ${left.join('; ')}` : '' };
}

// ---------------------------------------------------------------- the API, as HR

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
    throw Object.assign(new Error(`${method} ${path} -> ${res.status}: ${Array.isArray(message) ? message.join('; ') : message}`), { details });
  }
  return json.data ?? json;
}

/** As in seed-demo-hr.mjs. */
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

let codeUntil = 0;
/** Before a step that asks HR for a fresh code. One counts for five minutes. */
async function freshCode() {
  if (codeUntil - Date.now() > MINUTE) return;
  const { testCode: code } = await call('POST', '/auth/hr-access/code', {});
  codeUntil = Date.parse((await call('POST', '/auth/hr-access/confirm', { code, method: 'sms' })).codeUntil);
}

// ---------------------------------------------------------------- the services, as the Owner

let owner;
let ownersDb;
/** The services that a step of the Owner needs, put together as in test/hr-pay-payments.e2e-spec.ts. Each call is one request of the Owner. */
async function asOwner() {
  if (owner) return owner;
  if (!existsSync(join(API_DIR, 'dist/modules/payroll/payroll.service.js'))) throw new Error('the API is not built here (npm run build in apps/api).');
  const built = (path) => require(join(API_DIR, 'dist', path));
  // The settings that the API itself runs with. The start reads bank accounts, which are sealed with its key.
  const file = join(API_DIR, '.env');
  const settings = { ...(existsSync(file) ? parseEnv(readFileSync(file, 'utf8')) : {}), ...process.env };
  for (const name of ['SECRET_VAULT_KEYS', 'SECRET_VAULT_ACTIVE_KEY']) if (settings[name]) process.env[name] = settings[name];

  const { TenantContext } = built('common/tenant/tenant-context');
  const { PrismaService } = built('prisma/prisma.service');
  const { resolveRequestUser } = built('common/auth/membership-resolver');
  const { HrOffice } = built('common/auth/hr-office.service');
  const { FeatureFlagsService } = built('common/workflow-engine/ops/feature-flags.service');
  const { AuditService } = built('modules/audit/audit.service');
  const { PayrollLedgerAdapter } = built('modules/accounting/posting/payroll-ledger.adapter');
  const { PayrollBooks } = built('modules/payroll/books/payroll-books.service');
  const { PayrollService } = built('modules/payroll/payroll.service');
  const { PaySetupService } = built('modules/payroll/setup/pay-setup.service');
  const { HiddenPayService } = built('modules/payroll/hidden-pay.service');
  const { HrSettingsService } = built('modules/hr-settings/hr-settings.service');

  ownersDb = new PrismaService();
  const noCache = { get: async () => null, set: async () => 'OK', del: async () => 0 };
  const office = new HrOffice(new FeatureFlagsService({ get: (name) => settings[name] }, ownersDb, noCache));
  const audit = new AuditService(ownersDb);
  // Without the service that posts entries: nothing is approved here once the books are in use.
  const books = new PayrollBooks(new PayrollLedgerAdapter(null));
  const payroll = new PayrollService(ownersDb, audit, office, books);
  const setup = new PaySetupService(ownersDb, audit, payroll, books);
  const hiddenPay = new HiddenPayService(ownersDb, payroll, office, audit);
  const hrSettings = new HrSettingsService(ownersDb, audit, office);

  const user = await TenantContext.runWithSystemAccess(async () => resolveRequestUser(ownersDb, await ownersDb.user.findUniqueOrThrow({ where: { id: ownerId }, include: { role: true } }), companyId));
  if (user?.role !== 'OWNER') throw new Error('the demo company has no Owner.');
  const inCompany = (work) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  owner = {
    start: (dto) => inCompany(() => setup.start(user, dto)),
    hide: (employeeId, reason) => inCompany(() => hiddenPay.set(user, employeeId, { hidden: true, reason })),
    approve: (runId, dto) => inCompany(() => payroll.approve(user, runId, dto)),
    set: (key, dto) => inCompany(() => hrSettings.set(user, key, dto)),
  };
  return owner;
}

// ---------------------------------------------------------------- where it runs

/** The company of the HR data. Answers the note of an earlier run, if there is one. */
async function findCompany() {
  if (!prisma.hrPayroll || !prisma.hrPayInput) throw new Error('This release has no such payroll.');
  const { testMode } = await call('GET', '/auth/mobile/sign-in-options');
  if (testMode !== true) throw new Error('This is no test server: codes are really sent. Nothing was written.');
  // The same of the database, as in seed-demo-hr.mjs.
  const reallySent = await prisma.phoneVerification.count({ where: { provider: { notIn: ['dummy', 'none', 'whatsapp-test'] } } });
  if (reallySent) throw new Error('This is the database of a real server: codes were really sent from it. Nothing was written.');

  const hr = (await prisma.systemSetting.findUnique({ where: { key: HR_MARK } }))?.value;
  if (!hr?.finished) throw new Error('The HR data is not complete. Run seed-demo-hr.mjs first. Nothing was written.');
  companyId = hr.companyId;
  ({ people } = hr.done);
  const company = await prisma.company.findUnique({ where: { id: companyId }, select: { companyName: true, regionalSettings: { select: { timeZone: true } } } });
  if (!company) throw new Error('The demo company is not there any more. Nothing was written.');
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: company.regionalSettings?.timeZone ?? timeZone });
    timeZone = company.regionalSettings?.timeZone ?? timeZone;
  } catch { /* The server takes India's clocks then too. */ }
  // Who started the company first, as in seed-demo-hr.mjs.
  ownerId = (await prisma.companyMembership.findFirst({ where: { companyId, status: 'ACTIVE', role: { name: 'OWNER' } }, orderBy: { joinedAt: 'asc' }, select: { userId: true } }))?.userId;

  const note = (await prisma.systemSetting.findUnique({ where: { key: MARK } }))?.value;
  const found = note?.companyId === companyId ? note : null;
  const month = monthsLater(today().slice(0, 7), -1);
  const earlier = monthsLater(month, -1) < FIRST_PAY_MONTH ? null : monthsLater(month, -1);
  state = found ?? { companyId, day: today(), first: earlier ?? month, earlier, month, done: {}, endedAt: null, finished: false };
  state.left = [];
  console.log(`[demo-pay] ${company.companyName}, ${today()}${found ? `, first run on ${state.day}` : ''}`);
  return { found, hrId: hr.done['HR login'] };
}

/** Whether somebody else has begun to work with payroll: a start or a run that is not from here, or anything since the last run of this file. */
async function isInUse() {
  const payroll = await prisma.hrPayroll.findUnique({ where: { companyId }, select: { firstMonth: true } });
  const ownRuns = Object.values(state.done).flatMap(({ runId }) => runId ?? []);
  const otherRun = await prisma.payrollRun.findFirst({ where: { companyId, id: { notIn: ownRuns } }, select: { id: true } });
  if (otherRun || (payroll?.firstMonth && !('start' in state.done))) return true;
  if (!state.endedAt) return false;
  const ofPayroll = ['PAY', 'RUN_', 'COMPONENT_', 'BANK_'].map((startsWith) => ({ action: { startsWith } }));
  return (await prisma.hrHistory.count({ where: { companyId, createdAt: { gt: new Date(state.endedAt) }, OR: ofPayroll } })) > 0;
}

/** The people of the HR data who still are as it made them. Whoever has left, is paid per hour now or has a hidden pay is left alone. */
async function crew() {
  const employees = await prisma.employee.findMany({
    where: { companyId, id: { in: Object.values(people) }, isActive: true, status: 'ACTIVE', exitDate: null, joiningDate: { not: null }, payType: 'MONTHLY', payHiddenAt: null },
    select: { id: true, name: true, joiningDate: true },
  });
  return Object.keys(SALARIES).flatMap((key) => {
    const one = employees.find(({ id }) => id === people[key]);
    return one ? [{ key, id: one.id, name: one.name, joined: dayOf(one.joiningDate) }] : [];
  });
}
async function oneOf(key) {
  const person = (await crew()).find((one) => one.key === key);
  if (!person) throw new Error('the person is not as the HR data made them any more.');
  return person;
}

// ---------------------------------------------------------------- before the start

async function makeParts() {
  const there = await call('GET', '/payroll/components');
  const ids = {};
  for (const [key, part] of Object.entries(PARTS)) {
    const same = there.find(({ code }) => code === part.code);
    // By another name it is still the same part.
    const isSame = same?.isActive && same.calc === 'FIXED' && Object.entries(part).every(([field, value]) => field === 'name' || same[field] === value);
    if (same && !isSame) throw new Error(`"${same.name}" is here already, and is another part.`);
    ids[key] = (same ?? (await call('POST', '/payroll/components', part))).id;
  }
  return { said: Object.values(PARTS).map(({ name }) => name).join(', '), ids };
}

async function setSalaries() {
  const { ids } = state.done['parts of pay'];
  const since = `${taxYearOf(state.first)}-01`;
  const { made, but } = await forEach(await crew(), async ({ key, id, joined }) => {
    const there = (await prisma.employeeSalaryStructureLine.findMany({ where: { companyId, employeeId: id }, select: { componentId: true } })).map(({ componentId }) => componentId);
    if (there.some((componentId) => !Object.values(ids).includes(componentId))) throw new Error('somebody has set this pay already.');
    for (const [part, amount] of Object.entries(SALARIES[key])) {
      if (there.includes(ids[part])) continue;
      const line = await call('POST', `/payroll/employees/${id}/structure`, { componentId: ids[part], amount, effectiveFrom: joined > since ? joined : since, reason: 'The salary as it was on paper' });
      if (line.waits) throw new Error('changes of pay wait for the Owner here.');
    }
  });
  return { said: `${made} people${but}` };
}

/** Only what nobody has said yet. */
async function register() {
  const setup = await call('GET', `/payroll/setup?month=${state.first}`);
  const main = await prisma.shop.findFirst({ where: { companyId, shopNumber: SHOP_NUMBERS.HQ }, select: { id: true } });
  const { pf, esi } = REGISTRATION;
  await call('PATCH', '/payroll/setup', {
    defaultShopId: setup.defaultShopId ?? main?.id ?? null,
    ...(setup.pfRegistered === null ? { pfRegistered: true, pfCode: pf.code, pfSince: pf.since } : { pfRegistered: setup.pfRegistered, pfCode: setup.pfCode, pfSince: setup.pfSince }),
    ...(setup.esiRegistered === null ? { esiRegistered: true, esiCode: esi.code, esiSince: esi.since } : { esiRegistered: setup.esiRegistered, esiCode: setup.esiCode, esiSince: setup.esiSince }),
    version: setup.version,
  });
  return { said: 'PF and ESI with made-up numbers, and the main store for people without a shop' };
}

/**
 * The payroll knows only the rules of Tamil Nadu, and does not start while somebody works in a shop outside (OTHER_STATE in
 * src/modules/payroll/setup/start-check.ts). So the shop in Bengaluru stands under Hosur, the town on this side of the border.
 */
async function setPlaces() {
  const half = halfYearOf(state.first);
  let page = await call('GET', '/payroll/local-bodies');
  const bengaluru = await prisma.shop.findFirst({ where: { companyId, shopNumber: SHOP_NUMBERS.BENGALURU }, select: { id: true } });
  const placeIds = {};
  for (const [key, { kind, name, document, documentDate }] of Object.entries(PLACES)) {
    const find = () => page.places.find((place) => place.name === name);
    if (!find()) page = await call('POST', '/payroll/local-bodies', { kind, name, version: page.version });
    const { id, confirmed, startAmounts } = find();
    placeIds[key] = id;
    if (!confirmed.some(({ from }) => from <= half)) page = await call('POST', `/payroll/local-bodies/${id}/confirm`, { from: half, amounts: startAmounts, document, documentDate, version: page.version });
  }
  const open = page.shops.filter(({ state: where, localBodyId }) => where === null && !localBodyId);
  for (const { id } of open) {
    page = await call('PUT', `/payroll/shops/${id}/place`, { state: 'TN', localBodyId: id === bengaluru?.id ? placeIds.HOSUR : placeIds.CHENNAI, version: page.version });
  }
  return { said: `${open.length} shops, with the professional tax of Chennai and Hosur. The shop in Bengaluru stands under Hosur: the payroll knows only the rules of Tamil Nadu, and would not start` };
}

/**
 * HR types the days. From attendance a month could be calculated only once it is closed, and for that nothing of it may wait in
 * Approvals any more, where the HR data has left things for the Owner.
 */
async function chooseDays() {
  const { now, coming, earlier, version } = (await call('GET', '/hr-settings')).find(({ key }) => key === 'DAYS_FROM');
  if (now.id || coming.length || earlier.length) return { said: 'somebody has chosen already where the days of a month come from' };
  await call('POST', '/hr-settings/DAYS_FROM', { value: 'TYPED', from: `${state.first}-01`, reason: 'HR types them until every shop checks in by phone', version });
  return { said: `HR types the days of a month, from ${state.first} on` };
}

/** Takes what the server proposes about PF and ESI. Where it can only ask, because the pay is above a limit, HR says it. */
async function decideCovers() {
  const list = async () => (await call('GET', `/payroll/covers?month=${state.first}`)).people.filter(({ mayDecide, pf, esi }) => mayDecide && (pf?.open || esi?.open));
  const shown = ({ month, cover }) => ({ month, cover });
  const proposed = (await list()).flatMap(({ employee, version, pf, esi }) => {
    const [forPf, forEsi] = [pf?.open?.cover ? shown(pf.open) : null, esi?.open?.cover ? { ...shown(esi.open), until: esi.open.until } : null];
    return forPf || forEsi ? [{ employeeId: employee.id, version, pf: forPf, esi: forEsi }] : [];
  });
  const accepted = proposed.length ? await call('POST', '/payroll/covers/accept', { people: proposed }) : { saved: 0 };

  const { made, but } = await forEach((await list()).map((one) => ({ ...one, name: one.employee.name })), async ({ employee: { id }, version, pf, esi }) => {
    const isOurs = Object.values(people).includes(id);
    let at = version;
    if (pf?.open) {
      const cover = pf.open.cover ?? (isOurs ? 'PF_AND_PENSION' : 'OUT');
      const reason = isOurs ? 'Was in PF at the company before' : 'Was never in PF';
      at = (await call('POST', `/payroll/employees/${id}/pf`, { version: at, month: pf.open.month, cover, employeeOn: 'CEILING', employerOn: 'CEILING', reason })).version;
    }
    if (esi?.open) await call('POST', `/payroll/employees/${id}/esi`, { version: at, month: esi.open.month, cover: esi.open.cover ?? 'OUT', reason: 'Was not in ESI in this half-year' });
  });
  return { said: `proposals accepted for ${accepted.saved} people, and decided by hand for ${made}${but}` };
}

/** What a person was paid here from April on, and in the year before, as if the salary had been a little lower then. */
function totalsOf(key, joined) {
  const april = taxYearOf(state.first);
  const monthsIn = (from, to) => {
    let count = 0;
    for (let month = from; month < to; month = monthsLater(month, 1)) if (`${month}-01` >= joined) count += 1;
    return count;
  };
  const salary = ['BASIC', 'RENT', 'SPECIAL'].reduce((sum, part) => sum + SALARIES[key][part], 0);
  const lastYear = monthsIn(monthsLater(april, -12), april) * Math.round(salary * 0.0094) * 100;
  // Professional tax is cut in August and in January. Half a year of any salary here is above the last band of 75,000, which pays 1,250.
  const taken = (cutIn, halfYear) => (state.first > cutIn && `${halfYear}-01` >= joined ? '1250' : '0');
  return {
    pay: String(monthsIn(april, state.first) * salary), lastYearPay: lastYear ? String(lastYear) : null,
    ptFirstHalf: taken(monthsLater(april, 4), april), ptSecondHalf: taken(monthsLater(april, 9), monthsLater(april, 6)),
  };
}

/** Everybody who worked here before the first month needs them, or the start is refused. Of people from elsewhere nobody knows more than nothing. */
async function enterTotals() {
  const { columns, people: staff } = await call('GET', `/payroll/opening-totals?firstMonth=${state.first}`);
  const isAsked = (field) => columns.some((column) => column.field === field);
  const known = new Map((await crew()).map((person) => [person.id, person]));
  const open = staff.filter(({ mayChange, totals }) => mayChange && !totals);
  const { made, but } = await forEach(open.map((one) => ({ ...one, name: one.employee.name })), async ({ employee: { id }, version }) => {
    const ours = known.get(id);
    const { pay, lastYearPay, ptFirstHalf, ptSecondHalf } = ours ? totalsOf(ours.key, ours.joined) : { pay: '0', lastYearPay: null, ptFirstHalf: null, ptSecondHalf: null };
    await call('PUT', `/payroll/employees/${id}/opening-totals`, {
      firstMonth: state.first, pay: isAsked('pay') ? pay : '0', payWithoutBonus: isAsked('payWithoutBonus') ? pay : '0', incomeTax: '0', lastYearPay,
      ptFirstHalf: isAsked('ptFirstHalf') ? ptFirstHalf : null, ptSecondHalf: isAsked('ptSecondHalf') ? ptSecondHalf : null, version,
    });
  });
  return { said: `${made} people, up to the month before ${state.first}${but}` };
}

/** PaySetupService.start, as the Owner. It checks everything above once more, and refuses what is open. */
async function startPayroll() {
  const said = `the new payroll makes the runs from ${state.first} on`;
  const { version = 0, firstMonth = null } = (await prisma.hrPayroll.findUnique({ where: { companyId }, select: { version: true, firstMonth: true } })) ?? {};
  // It can be there already only when a run of this file was cut off right after it.
  if (firstMonth) return { said };
  // Somebody can have been refused above, or was added since. Both only do what is open.
  await decideCovers();
  await enterTotals();
  await (await asOwner()).start({ firstMonth: state.first, endOldDeductions: false, deleteDrafts: false, version });
  return { said };
}

// ---------------------------------------------------------------- people

async function enterNumbers() {
  const inEsi = new Set((await prisma.hrEsiCover.findMany({ where: { companyId, cover: 'IN' }, select: { employeeId: true } })).map(({ employeeId }) => employeeId));
  const { made, but } = await forEach(await crew(), async ({ key, id }) => {
    const there = (await prisma.employeeSecret.findMany({ where: { companyId, employeeId: id }, select: { kind: true } })).map(({ kind }) => kind);
    const numbers = {
      ...(!there.includes('UAN') && { uanNumber: `9990000000${numberOf(key)}` }),
      ...(inEsi.has(id) && !there.includes('ESI_NUMBER') && { esiNumber: `99900000${numberOf(key)}` }),
    };
    if (!Object.keys(numbers).length) return false;
    await call('PATCH', `/employees/${id}`, numbers);
  });
  return { said: `made-up PF and ESI numbers of ${made} people${but}` };
}

const accountNumber = (key) => `0000000010${numberOf(key)}`;
async function enterAccounts() {
  const { made, but } = await forEach((await crew()).filter(({ key }) => key !== WITHOUT_ACCOUNT), async ({ key, id, name }) => {
    const path = `/payroll/employees/${id}/bank-accounts`;
    const { version, lines } = await call('GET', path);
    if (lines.length) return false;
    await freshCode();
    const account = key === BY_UPI ? { way: 'UPI', upi: `${key}.demo@demobank` } : { way: 'BANK', holder: name, account: accountNumber(key), ifsc: IFSC[0] };
    await call('POST', path, { ...account, from: today(), version });
  });
  return { said: `${made} people, one of them with a UPI ID. Imran has none${but}` };
}

/** HiddenPayService.set, as the Owner. After everything that HR has to enter for the person, and before the first run. */
async function hidePay() {
  const { id, name } = await oneOf(HIDDEN);
  await (await asOwner()).hide(id, 'Agreed between her and the Owner alone');
  return { said: `the pay of ${name} is for the Owner alone, and in no run of HR` };
}

async function giveAdvance() {
  const { key, ...advance } = ADVANCE;
  const { id, name } = await oneOf(key);
  const givenOn = `${state.first}-10`;
  const { firstCuts, inBooks } = await call('GET', `/payroll/advances/limits?employeeId=${id}&givenOn=${givenOn}`);
  if (inBooks) throw new Error('the books are in use, and somebody has to choose the account that the money left.');
  await freshCode();
  await call('POST', '/payroll/advances', { ...advance, employeeId: id, givenOn, firstCut: firstCuts[0], key: idOf('advance') });
  return { said: `${advance.amount} rupees for ${name}, ${advance.monthlyCut} a month from ${firstCuts[0]} on` };
}

// ---------------------------------------------------------------- runs

async function makeRun(month) {
  const period = { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5, 7)) };
  // As at the start.
  const there = await prisma.payrollRun.findFirst({ where: { companyId, ...period, type: 'MONTHLY', ownerOnly: false }, select: { id: true } });
  const { id } = there ?? (await call('POST', '/payroll/runs', period));
  return { said: 'made', runId: id };
}

/** On how many days of a month HR has found a person absent, in halves. */
async function absentDays(employeeId, month) {
  const date = { gte: new Date(`${month}-01T00:00:00Z`), lt: new Date(`${monthsLater(month, 1)}-01T00:00:00Z`) };
  const days = await prisma.hrDayCorrection.findMany({ where: { companyId, employeeId, date, kind: 'RESULT', undoneAt: null }, select: { first: true, second: true } });
  return days.flatMap(({ first, second }) => [first, second]).filter((half) => half === 'ABSENT').length / 2;
}

const typeInput = (employeeId, month, { kind, ...input }) => call('POST', '/payroll/inputs', { ...input, employeeId, month, kind, key: idOf('input', month, employeeId, kind) });
/** A number: it takes the place of none. */
const number = (kind, value, reason) => ({ kind, number: String(value), replaces: null, reason });

async function typeInputs(month) {
  const commission = state.done['parts of pay'].ids.COMMISSION;
  const isNewest = month === state.month;
  const sold = (amount) => ({ kind: 'EARNING', componentId: commission, amount, reason: 'Commission by the sales of the month' });
  const typed = {
    fathima: [sold(isNewest ? '2200' : '1500')],
    vignesh: [sold(isNewest ? '1800' : '1200')],
    imran: [sold(isNewest ? '1500' : '900')],
    // Extra hours are paid by the normal hours of the month, so both are typed.
    suresh: isNewest ? [number('HOURS', 208, 'The hours of a full month'), number('EXTRA_HOURS', 6, 'Stock count in two evenings')] : [],
    joseph: isNewest ? [] : [number('UNPAID_DAYS', 1, 'Did not come and did not call, by the register on paper')],
  };
  const absent = [];
  const { made, but } = await forEach(await crew(), async ({ key, id, name }) => {
    const inputs = [...(typed[key] ?? [])];
    const days = isNewest ? await absentDays(id, month) : 0;
    if (days) {
      inputs.push(number('UNPAID_DAYS', days, 'Absent without leave, by the attendance'));
      absent.push(name);
    }
    if (!inputs.length) return false;
    for (const input of inputs) await typeInput(id, month, input);
  });
  return { said: `${made} people${absent.length ? `, with unpaid days by the attendance for ${absent.join(', ')}` : ''}${but}` };
}

/** Professional tax is taken with the pay of August and January, and then somebody has to say yes to what is proposed. In other months the list is left for the Owner to look at. */
async function decideTaxes() {
  const waiting = (await call('GET', '/payroll/covers?show=open')).people.filter(({ mayDecide, tax }) => mayDecide && tax);
  const proposed = waiting.filter(({ tax }) => tax.open === 'CONFIRM');
  if (proposed.length) await call('POST', '/payroll/covers/accept', { people: proposed.map(({ employee, version, tax }) => ({ employeeId: employee.id, version, pf: null, esi: null, tax: { halfYear: tax.halfYear, amount: tax.amount } })) });
  for (const { employee, version, tax } of waiting.filter(({ tax: { open } }) => open === 'NO_INCOME' || open === 'JOINED_LATER')) {
    const { tax: own } = await call('GET', `/payroll/employees/${employee.id}/pay`);
    const { amount } = own.halfYears.find(({ halfYear }) => halfYear === tax.halfYear).amounts.at(-1);
    await call('POST', `/payroll/employees/${employee.id}/pt`, { version, halfYear: tax.halfYear, amount, notBefore: null, reason: 'By the salary here: nothing is known of the year before' });
  }
}

/** Calculates, puts right what can be put right, looks at every point and sends the run for review. Somebody without pay, such as a person who was added by hand, is left out of it. */
async function sendForReview(month) {
  const { runId } = state.done[`run of ${month}`];
  const { status } = await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { status: true } });
  // As at the start: cut off right after it was sent.
  if (status !== 'DRAFT') return { said: `the run is ${status} already` };
  const calculate = () => call('POST', `/payroll/runs/${runId}/generate`);
  let { created, notCalculated } = await calculate();
  if (notCalculated.some(({ reason }) => reason === 'PT_NOT_DECIDED')) {
    await decideTaxes();
    ({ created, notCalculated } = await calculate());
  }
  if (!created) throw new Error(`nobody gets a payslip. ${notCalculated.map(({ name, text }) => `${name}: ${text}`).join(' ')}`);
  const leftOut = [];
  const leaveOut = async (employeeId, name, why) => {
    await typeInput(employeeId, month, { kind: 'LEAVE_OUT', reason: `For now: ${why}`.slice(0, 500) });
    leftOut.push(`${name} (${why})`);
  };
  for (const { employeeId, name, text } of notCalculated) await leaveOut(employeeId, name, text);
  if (notCalculated.length) await calculate();

  const look = () => call('GET', `/payroll/runs/${runId}/check`);
  let check = await look();
  const aboutPeople = new Map(check.mustFix.flatMap((point) => (point.employeeId ? [[point.employeeId, point]] : [])));
  for (const { employeeId, name, text } of aboutPeople.values()) await leaveOut(employeeId, name, text);
  if (aboutPeople.size) {
    await calculate();
    check = await look();
  }
  const { calculation, lookAt } = check;
  const { netTotal, employeeCount } = await call('POST', `/payroll/runs/${runId}/review`, { calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) });
  return { said: `${employeeCount} people, ${netTotal} rupees net, ${lookAt.length} points looked at${leftOut.length ? `. Left out of it: ${leftOut.join('; ')}` : ''}` };
}

/** PayrollService.approve, as the Owner, with the total and the review that are stored. */
async function approve(month) {
  const { runId } = state.done[`run of ${month}`];
  const { netTotal, reviewedAt, status } = await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { netTotal: true, reviewedAt: true, status: true } });
  // As at the start.
  if (status === 'APPROVED' || status === 'PAID') return { said: `the run is ${status} already` };
  const settings = await prisma.accountingSettings.findUnique({ where: { companyId }, select: { status: true } });
  if (settings?.status === 'ACTIVE') throw new Error('the books are in use, and the approval makes an entry there: approve it as the Owner.');
  await (await asOwner()).approve(runId, { expectedNetTotal: netTotal.toFixed(2), reviewedAt: reviewedAt.toISOString() });
  return { said: `${netTotal.toFixed(2)} rupees net` };
}

/** Records who was paid, which gives out the payslips too. */
async function recordPayments(month) {
  const { runId } = state.done[`run of ${month}`];
  const { payments, payDue } = await call('GET', `/payroll/runs/${runId}/payments`);
  const wayOf = ({ accountNow, upi }) => (accountNow ? 'BANK' : upi ? 'UPI' : 'CASH');
  const date = payDue && payDue < today() ? payDue : today();
  const said = [];
  for (const how of ['BANK', 'UPI', 'CASH']) {
    const lines = payments.filter((line) => line.state === 'OPEN' && line.mayChange && wayOf(line) === how);
    if (!lines.length) continue;
    const paise = lines.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0);
    await freshCode();
    const { released } = await call('POST', `/payroll/runs/${runId}/payments`, {
      ids: lines.map(({ id }) => id), how, date, reference: how === 'CASH' ? null : `DEMO-${how}-${month}`, fileId: null, notPaidBy: [], expectedTotal: (paise / 100).toFixed(2),
    });
    said.push(`${lines.length} by ${how} (${released} payslips given out)`);
  }
  return { said: said.join(', ') || 'nobody was left to be paid' };
}

// ---------------------------------------------------------------- what waits for the Owner

/** HrSettingsService.set, as the Owner. Not before the salaries and accounts are there, because from then on every change of them by HR waits. */
async function letChangesWait() {
  const chosen = await prisma.hrCompanyRule.findFirst({ where: { companyId, key: 'PAYROLL_APPROVAL' }, select: { id: true } });
  if (chosen) return { said: 'somebody has chosen already what waits for the Owner' };
  await (await asOwner()).set('PAYROLL_APPROVAL', { value: 'OWNER_ALL', from: today(), reason: 'I want to see every change of pay first' });
  return { said: 'changes of pay and of bank accounts wait for the Owner' };
}

const mustWait = ({ waits }) => { if (!waits) throw new Error('a change would count at once here, and not wait for the Owner.'); };
async function askForRaise() {
  const { key, id, name } = await oneOf('fathima');
  mustWait(await call('GET', `/payroll/employees/${id}/pay`));
  const [amount, effectiveFrom] = [SALARIES[key].BASIC + 1500, `${monthsLater(today().slice(0, 7), 1)}-01`];
  await call('POST', `/payroll/employees/${id}/structure`, { componentId: state.done['parts of pay'].ids.BASIC, amount, effectiveFrom, reason: 'Raise after a good year' });
  return { said: `basic pay of ${name}, ${SALARIES[key].BASIC} to ${amount} rupees from ${effectiveFrom} on` };
}
async function askForAccount() {
  const { id, name } = await oneOf('anitha');
  const path = `/payroll/employees/${id}/bank-accounts`;
  const page = await call('GET', path);
  mustWait(page);
  await freshCode();
  await call('POST', path, { way: 'BANK', holder: name, account: '000000002099', ifsc: IFSC[1], from: today(), version: page.version });
  return { said: `another bank account of ${name}` };
}

/** What the Owner finds, as HR may know it. */
async function tellWhatIsThere() {
  const [runs, advances, dues] = [await call('GET', '/payroll/runs'), await call('GET', '/payroll/advances'), await call('GET', '/payroll/dues')];
  const waiting = await prisma.hrPayChange.count({ where: { companyId, state: 'WAITING' } });
  const say = (what) => console.log(`[demo-pay]   ${what}`);
  for (const { periodYear, periodMonth, status, netTotal, employeeCount } of runs) say(`Run ${periodYear}-${String(periodMonth).padStart(2, '0')}: ${status}, ${employeeCount} people, ${netTotal} net`);
  for (const { employee, amount, left, nextCut } of advances) say(`Advance of ${employee.name}: ${left} of ${amount} left, next cut ${nextCut}`);
  for (const { id, amount, dueOn, state: paid } of dues) say(`Due ${id}: ${amount} by ${dueOn}, ${paid}`);
  say(`Changes that wait for the Owner: ${waiting}`);
}

async function makeAll() {
  const { earlier, month } = state;
  await step('parts of pay', [], makeParts);
  await step('salaries', ['parts of pay'], setSalaries);
  await step('registration', [], register);
  await step('places', ['registration'], setPlaces);
  await step('days of a month', [], chooseDays);
  await step('PF and ESI', ['salaries', 'registration'], decideCovers);
  await step('opening totals', [], enterTotals);
  await step('start', ['places', 'days of a month', 'PF and ESI', 'opening totals'], startPayroll);

  await step('PF and ESI numbers', ['PF and ESI'], enterNumbers);
  // After the start, which compares accounts with the records, and before the changes wait.
  await step('bank accounts', ['start'], enterAccounts);
  await step('hidden pay', ['start', 'bank accounts'], hidePay);
  await step('advance', ['start', 'salaries'], giveAdvance);

  for (const one of [earlier, month].filter(Boolean)) {
    await step(`run of ${one}`, ['start', 'salaries'], () => makeRun(one));
    await step(`inputs of ${one}`, [`run of ${one}`], () => typeInputs(one));
    await step(`review of ${one}`, [`inputs of ${one}`], () => sendForReview(one));
    if (one === month) continue;
    await step(`approval of ${one}`, [`review of ${one}`], () => approve(one));
    await step(`payments of ${one}`, [`approval of ${one}`], () => recordPayments(one));
  }

  await step('changes wait', ['start', 'bank accounts'], letChangesWait);
  await step('raise that waits', ['changes wait'], askForRaise);
  await step('bank account that waits', ['changes wait'], askForAccount);
}

async function main() {
  const { found, hrId } = await findCompany();
  if (state.finished) return console.log(`[demo-pay] Everything was made on ${state.day}, and nothing is made again.`);
  // Cut off in the middle, nobody can tell what was made since.
  const wasCutOff = !!found && !found.endedAt;
  if (!wasCutOff && (await isInUse())) {
    if (found) {
      state.finished = true;
      await save();
    }
    return console.log(`[demo-pay] Somebody works with payroll here, so nothing ${found ? 'more ' : ''}is made.`);
  }
  await signIn(hrId);
  // Refused while the new payroll is switched off for the company. Then nothing is written.
  await call('GET', '/payroll/setup');

  state.endedAt = null;
  await save();
  await makeAll();
  state.finished = !state.left.length;
  state.endedAt = new Date().toISOString();
  await save();
  await tellWhatIsThere().catch((error) => console.warn(`[demo-pay] ! ${textOf(error)}`));
  console.log(state.finished ? '[demo-pay] Done.' : `[demo-pay] Done, without ${state.left.join(', ')}. The next run tries these again, unless somebody works with payroll here by then.`);
}

main()
  .catch((error) => {
    console.error(`[demo-pay] Stopped: ${textOf(error)}`);
    process.exitCode = 1;
  })
  .finally(async () => {
    await Promise.allSettled([prisma.$disconnect(), ownersDb?.$disconnect()]);
    // What the services loaded may keep timers.
    process.exit();
  });
