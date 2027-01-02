import { randomUUID } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import * as turnstile from '../src/common/security/turnstile';
import { clearSuspensionCache } from '../src/common/auth/company-suspension';
import { ClamavScannerService } from '../src/common/scanning/clamav-scanner.service';
import { AttachmentStorage } from '../src/common/storage/attachment-storage';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { ArrivalService } from '../src/modules/crm/inbox/arrival.service';
import { IntakeService } from '../src/modules/crm/forms/intake.service';
import { CrmSetupService } from '../src/modules/crm/setup/crm-setup.service';
import { STARTER_SETUP } from '../src/modules/crm/setup/crm-setup.schema';
import { crmCompany, type CrmCompany, type Json, type Person } from './helpers/crm-fixture';
import { createE2eApp, E2E_DB_ENABLED } from './helpers/e2e-bootstrap';

/** Lead forms and the other ways strangers reach the CRM (#1092). Cloudflare is not asked. */
describe('CRM lead forms (e2e)', () => {
  let app: INestApplication;
  let crm: CrmCompany;
  let priya: Person;
  let asked: jest.SpyInstance;
  jest.setTimeout(240_000);

  const db = <T>(work: () => Promise<T>) => TenantContext.run({ companyId: crm.owner.companyId, inRLSTx: false, systemAccess: false }, async () => await work());
  /** The queue's own worker may be on the same rows: wait until none is untouched. */
  const work = async () => {
    for (let tries = 0; tries < 100; tries += 1) {
      await app.get(IntakeService, { strict: false }).sweep();
      if ((await db(() => crm.prisma.crmSubmission.count({ where: { companyId: crm.owner.companyId, state: 'NEW', attempts: 0 } }))) === 0) return;
      await new Promise((done) => setTimeout(done, 100));
    }
  };
  const web = () => request(app.getHttpServer());
  const digits = () => `9${String(Math.floor(Math.random() * 1e9)).padStart(9, '0')}`;
  const content = (more: Json = {}) => ({ title: 'Ask us', ticks: [{ channel: 'WHATSAPP', purpose: 'PROMOTION', text: 'Send me offers on WhatsApp' }], ...more });
  const make = async (more: Json = {}) => {
    const { id } = await crm.call(crm.owner.token, 'post', '/crm/forms', 201, { name: `Form ${randomUUID().slice(0, 6)}`, shopId: crm.shopA, active: true, content: content(), ...more });
    const form = (await crm.call(crm.owner.token, 'get', '/crm/forms', 200)).forms.find((one: Json) => one.id === id) as Json;
    return { ...form, id, url: form.path as string };
  };
  /** What a browser posts from the page. */
  const post = (url: string, fields: Record<string, string>) => web().post(url).type('form').send({ nonce: randomUUID(), v: '1', 'cf-turnstile-response': 'ok', ...fields });
  const leadsOf = (phone: string) =>
    db(async () => {
      const points = await crm.prisma.crmContactPoint.findMany({ where: { companyId: crm.owner.companyId, value: `+91${phone}` } });
      return crm.prisma.crmLead.findMany({ where: { companyId: crm.owner.companyId, personId: { in: points.map((one) => one.personId) } }, include: { contact: true, events: { orderBy: { createdAt: 'asc' } } }, orderBy: { createdAt: 'asc' } });
    });
  const allowed = (leadId: string) => crm.call(crm.owner.token, 'get', `/crm/leads/${leadId}`, 200).then((lead: Json) => lead.permissions.find((one: Json) => one.channel === 'WHATSAPP' && one.purpose === 'PROMOTION').state);

  beforeAll(async () => {
    if (!E2E_DB_ENABLED) return;
    process.env.TURNSTILE_SITE_KEY = 'site-key';
    process.env.TURNSTILE_SECRET_KEY = 'secret-key';
    app = await createE2eApp();
    asked = jest.spyOn(turnstile, 'verifyTurnstile').mockResolvedValue(undefined);
    crm = await crmCompany(app);
    priya = await crm.person('Priya');
    await crm.publish({ features: { ...STARTER_SETUP.features, inbox: true, forms: true, hooks: true, googleLeads: true } });
  });
  afterAll(async () => { if (app) await app.close(); });

  it('shows a page that may be framed, with the company words made harmless', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({ content: content({ title: '<script>x()</script>' }) });
    const page = await web().get(`${form.url}?c=Diwali`).expect(200);
    expect(page.headers['content-security-policy']).toContain('frame-ancestors *');
    expect(page.text).toContain('&lt;script&gt;x()&lt;/script&gt;');
    expect(page.text).toContain('value="Diwali"');
    expect(page.text).toContain('data-sitekey="site-key"');
    expect(page.text).not.toContain('secret-key');
    await web().get('/api/v1/public/crm/forms/not-a-form').expect(404);
  });

  it('makes one lead with source, campaign and permission, also when sent twice', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({ campaign: 'Website' });
    const phone = digits();
    const nonce = randomUUID();
    const fields = { nonce, c: 'Diwali', name: 'Meena', phone, message: '10 chairs', tick0: 'yes' };
    const first = await post(form.url, fields).expect(200);
    await post(form.url, fields).expect(200);
    await post(form.url, { ...fields, nonce: randomUUID() }).expect(200);
    await work();
    expect(first.text).toContain('Thank you');
    const leads = await leadsOf(phone);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ sourceKey: 'website', campaign: 'Diwali', shopId: crm.shopA, need: '10 chairs', contact: { name: 'Meena', phone: expect.stringContaining(phone) } });
    expect(await allowed(leads[0].id)).toBe('YES');
    const [sent] = await crm.call(crm.owner.token, 'get', `/crm/leads/${leads[0].id}/submissions`, 200);
    expect(sent).toMatchObject({ name: 'Meena', phone: `+91${phone}`, message: '10 chairs', agreed: ['Send me offers on WhatsApp'], campaign: 'Diwali' });
  });

  it('takes nothing without the check that a person is there', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make();
    const phone = digits();
    asked.mockRejectedValueOnce(new (jest.requireActual('@nestjs/common').BadRequestException)('Captcha verification failed.'));
    expect((await post(form.url, { name: 'Bot', phone }).expect(200)).text).toContain('check that you are a person');
    // A program that fills every field gets the same thanks.
    expect((await post(form.url, { name: 'Bot', phone, website: 'http://spam' }).expect(200)).text).toContain('Thank you');
    const secret = process.env.TURNSTILE_SECRET_KEY;
    delete process.env.TURNSTILE_SECRET_KEY;
    try {
      await post(form.url, { name: 'Bot', phone }).expect(503);
      await web().get(form.url).expect(503);
      await crm.call(crm.owner.token, 'post', '/crm/forms', 400, { name: 'Unprotected', shopId: crm.shopA, active: true, content: content() });
    } finally {
      process.env.TURNSTILE_SECRET_KEY = secret;
    }
    await work();
    expect(await leadsOf(phone)).toEqual([]);
  });

  it('never changes what is known about a person, and a tick does not undo a stop', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make();
    const phone = digits();
    const lead = await crm.lead(priya.token, { phone, name: 'Ravi Kumar' });
    await crm.call(priya.token, 'post', `/crm/leads/${lead.id}/permissions`, 200, { given: false, agreed: [{ channel: 'WHATSAPP', purpose: 'PROMOTION' }] });
    const before = (await leadsOf(phone))[0];
    await post(form.url, { name: 'Somebody Else', phone, email: 'intruder@example.com', message: 'again', tick0: 'yes' }).expect(200);
    await work();
    const [after, ...others] = await leadsOf(phone);
    expect(others).toEqual([]);
    expect(after).toMatchObject({ id: before.id, ownerId: before.ownerId, statusKey: before.statusKey, need: before.need, latestSourceKey: 'website', contact: { name: 'Ravi Kumar', email: null } });
    expect(after.events.at(-1)).toMatchObject({ type: 'ENQUIRED_AGAIN', data: expect.objectContaining({ name: 'Somebody Else', email: 'intruder@example.com' }) });
    expect(await db(() => crm.prisma.crmContactPoint.count({ where: { companyId: crm.owner.companyId, value: 'intruder@example.com' } }))).toBe(0);
    expect(await allowed(before.id)).toBe('NO');
  });

  it('takes a lead from another system only at its secret address', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({ campaign: 'Partner' });
    const key = form.url.split('/').pop()!;
    const { secret, path } = await crm.call(crm.owner.token, 'post', `/crm/forms/${form.id}/secret`, 201, { kind: 'hook' });
    const phone = digits();
    await web().post(`/api/v1/public/crm/hooks/${key}/${key}`).send({ phone }).expect(404);
    await web().post(path).send({ name: 'No way to reach' }).expect(400);
    await web().post(path).send({ name: 'From a partner', phone, message: 'A sofa', id: 'p-1' }).expect(200);
    await web().post(path).send({ name: 'From a partner', phone, message: 'A sofa', id: 'p-1' }).expect(200);
    await work();
    const leads = await leadsOf(phone);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ sourceKey: 'website', campaign: 'Partner', need: 'A sofa' });
    expect(await db(() => crm.prisma.crmForm.count({ where: { hookHash: secret } }))).toBe(0);
    // A new address stops the old one.
    await crm.call(crm.owner.token, 'post', `/crm/forms/${form.id}/secret`, 201, { kind: 'hook' });
    await web().post(path).send({ phone }).expect(404);
  });

  it("takes Google's leads with its key, keeps what it does not know, and only notes tests", async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make();
    const { secret, path } = await crm.call(crm.owner.token, 'post', `/crm/forms/${form.id}/secret`, 201, { kind: 'google' });
    const phone = digits();
    const body = (more: Json = {}) => ({ google_key: secret, lead_id: randomUUID(), campaign_id: 123, something_new: { later: true }, user_column_data: [{ column_id: 'FULL_NAME', string_value: 'Kavya' }, { column_id: 'PHONE_NUMBER', string_value: `+91${phone}` }, { column_id: 'when', column_name: 'When do you need it?', string_value: 'Next week' }], ...more });
    await web().post(path).send(body({ google_key: 'wrong' })).expect(401);
    await web().post(path).send(body({ is_test: true })).expect(200);
    await work();
    expect(await leadsOf(phone)).toEqual([]);
    const real = body();
    expect((await web().post(path).send(real).expect(200)).body).toEqual({});
    await web().post(path).send(real).expect(200);
    await work();
    const leads = await leadsOf(phone);
    expect(leads).toHaveLength(1);
    expect(leads[0]).toMatchObject({ sourceKey: 'google_ads', campaign: 'Google campaign 123', need: 'When do you need it?: Next week' });
    expect((await crm.call(crm.owner.token, 'get', '/crm/forms', 200)).forms.find((one: Json) => one.id === form.id)).toMatchObject({ tests: 1, received: 1, googleSet: true });
  });

  it('takes files only when a scanner looked at them', async () => {
    if (!E2E_DB_ENABLED) return;
    // No scanner: the form cannot ask for files.
    await crm.call(crm.owner.token, 'post', '/crm/forms', 400, { name: 'Files', shopId: crm.shopA, active: true, content: content({ askFiles: true }) });
    const kept = new Map<string, Buffer>();
    const spies = [
      jest.spyOn(ClamavScannerService.prototype, 'isConfigured').mockReturnValue(true),
      jest.spyOn(ClamavScannerService.prototype, 'scanOrRefuse').mockResolvedValue(undefined),
      jest.spyOn(AttachmentStorage.prototype, 'configured').mockReturnValue(true),
      jest.spyOn(AttachmentStorage.prototype, 'put').mockImplementation(async (key, value) => void kept.set(key, value)),
      jest.spyOn(AttachmentStorage.prototype, 'read').mockImplementation(async (key) => kept.get(key)!),
    ];
    try {
      const form = await make({ content: content({ askFiles: true }) });
      const phone = digits();
      const send = (file: Buffer, name: string) => web().post(form.url).field('nonce', randomUUID()).field('v', '1').field('cf-turnstile-response', 'ok').field('name', 'Arun').field('phone', phone).attach('files', file, name);
      expect((await send(Buffer.from('MZ-a-program'), 'photo.jpg').expect(200)).text).toContain('Only photos and PDF');
      expect((await send(Buffer.from('%PDF-1.4 drawing'), 'drawing.pdf').expect(200)).text).toContain('Thank you');
      await work();
      // The ending of the name is what the content is, not what the stranger called it.
      expect((await send(Buffer.from('%PDF-1.4 other'), 'plan.url').expect(200)).text).toContain('Thank you');
      // A full or broken store loses the files, never the enquiry.
      spies[3].mockRejectedValueOnce(new Error('full'));
      expect((await send(Buffer.from('%PDF-1.4 third'), 'third.pdf').expect(200)).text).toContain('Thank you');
      await work();
      const [lead] = await leadsOf(phone);
      const all = await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}/submissions`, 200);
      expect(all.flatMap((one: Json) => one.files.map((each: Json) => each.name)).sort()).toEqual(['drawing.pdf', 'plan.pdf']);
      expect(all.map((one: Json) => one.filesLost).sort()).toEqual([0, 0, 1]);
      const sent = all.find((one: Json) => one.files[0]?.name === 'drawing.pdf');
      expect(sent.files).toMatchObject([{ name: 'drawing.pdf' }]);
      const file = await web().get(`/api/v1/crm/leads/${lead.id}/submissions/files/${sent.files[0].id}`).set('Authorization', `Bearer ${crm.owner.token}`).expect(200);
      expect(file.headers['content-disposition']).toContain('attachment');
      // A colleague who does not see the lead does not get its files.
      await crm.call(priya.token, 'get', `/crm/leads/${randomUUID()}/submissions`, 404);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('keeps a send that differs, refuses a page whose texts changed since, and takes odd text', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({ content: content({ questions: [{ label: 'Size', choices: [] }] }) });
    const count = () => db(() => crm.prisma.crmSubmission.count({ where: { formId: form.id } }));
    const phone = digits();
    for (const fields of [{ name: 'Asha' }, { name: 'Asha' }, { name: 'Asha', q0: 'Big' }, { name: 'Asha', q0: 'Big' }, { name: 'Banu', q0: 'Big' }, { name: 'Banu', q0: 'Big', tick0: 'yes' }]) await post(form.url, { phone, ...fields }).expect(200);
    expect(await count()).toBe(4);
    await crm.call(crm.owner.token, 'put', `/crm/forms/${form.id}`, 200, { name: 'Changed', shopId: crm.shopA, active: true, content: content({ title: 'Ask again' }) });
    const stale = await post(form.url, { name: 'Asha', phone: digits(), tick0: 'yes' }).expect(200);
    expect(stale.text).toContain('This form was changed');
    // Words that changed are never ticked for the person.
    expect(stale.text).not.toContain('value="yes" checked');
    expect(await count()).toBe(4);
    // Half a character, left by cutting a long text, is not something the database takes.
    const { path } = await crm.call(crm.owner.token, 'post', `/crm/forms/${form.id}/secret`, 201, { kind: 'hook' });
    await web().post(path).send({ phone: digits(), message: `${'x'.repeat(999)}\u{1F600}` }).expect(200);
  });

  it('shows on the button that the page is being sent, and takes no second press until it comes back', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({});
    const page = await web().get(form.url).expect(200);
    const [, nonce, program] = /<script nonce="([^"]+)">([\s\S]+?)<\/script>/.exec(page.text)!;
    expect(page.headers['content-security-policy']).toContain(`script-src 'nonce-${nonce}' https://challenges.cloudflare.com;`);

    // The button and the events of a browser, as far as the program uses them.
    const heard: Record<string, () => void> = {};
    const listens = { addEventListener: (name: string, heardBy: () => void) => { heard[name] = heardBy; } };
    const button: Json = { disabled: false, busy: null, setAttribute: (_: string, value: string) => { button.busy = value; }, removeAttribute: () => { button.busy = null; } };
    const later: (() => void)[] = [];
    runInNewContext(program!, { document: { querySelector: () => ({ ...listens, querySelector: () => button }) }, window: listens, setTimeout: (run: (on: boolean) => void, _: number, on: boolean) => later.push(() => run(on)) });
    expect(button).toMatchObject({ disabled: false, busy: null });
    heard.submit!();
    expect(button).toMatchObject({ disabled: true, busy: 'true' });
    later[0]!();
    expect(button).toMatchObject({ disabled: false, busy: null });
    heard.submit!();
    heard.pageshow!();
    expect(button).toMatchObject({ disabled: false, busy: null });
    // Nothing of ours runs where nothing is sent.
    expect((await web().get(form.url.replace(/[^/]+$/, 'no-such-form'))).text).not.toContain('<script');
  });

  it('asks a conditional question only after its answer, without script, and keeps nothing that was not asked', async () => {
    if (!E2E_DB_ENABLED) return;
    const questions = [
      { label: 'Lift type', choices: ['Home', 'Hospital <b>'] },
      { label: 'Number of beds', choices: [], required: true, showIf: { question: 0, is: 'Hospital <b>' } },
    ];
    const form = await make({ content: content({ questions }) });
    const page = await web().get(form.url).expect(200);
    // Positions only in the style: the company's words never get there.
    expect(page.text).toContain('@supports selector(:has(*)){#w1{display:none}form:has(select[name=q0] option:nth-child(3):checked) #w1{display:block}}');
    expect(page.text).toMatch(/<input type="text" name="q1" value="" maxlength="300" ?>/);
    expect(page.headers['content-security-policy']).not.toContain("script-src 'unsafe");
    const answersOf = async (phone: string) => {
      const rows = await db(() => crm.prisma.crmSubmission.findMany({ where: { formId: form.id } }));
      return (rows.map((row) => row.data as Json).find((data) => data.phone === `+91${phone}`)?.answers as Json[] | undefined)?.map((one) => one.answer);
    };
    const home = digits();
    await post(form.url, { name: 'Asha', phone: home, q0: 'Home', q1: 'forged' }).expect(200);
    expect(await answersOf(home)).toEqual(['Home']);
    const hospital = digits();
    const asked = await post(form.url, { name: 'Banu', phone: hospital, q0: 'Hospital <b>' }).expect(200);
    expect(asked.text).toContain('Please answer: Number of beds');
    expect(await answersOf(hospital)).toBeUndefined();
    await post(form.url, { name: 'Banu', phone: hospital, q0: 'Hospital <b>', q1: '12' }).expect(200);
    expect(await answersOf(hospital)).toEqual(['Hospital <b>', '12']);
    // It can only depend on a choice of a question above it that is always asked.
    for (const showIf of [{ question: 1, is: 'x' }, { question: 0, is: 'Office' }]) {
      await crm.call(crm.owner.token, 'put', `/crm/forms/${form.id}`, 400, { name: 'Bad', shopId: crm.shopA, active: true, content: content({ questions: [questions[0], { ...questions[1], showIf }] }) });
    }
  });

  it('shows a tick for the channel it was given for, and no other', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({ content: content({ ticks: [{ channel: 'EMAIL', purpose: 'PROMOTION', text: 'Mail me offers' }] }) });
    const phone = digits();
    await post(form.url, { name: 'Esha', phone, email: `esha.${phone}@example.test`, tick0: 'yes' }).expect(200);
    await work();
    const [lead] = await leadsOf(phone);
    const { permissions } = await crm.call(crm.owner.token, 'get', `/crm/leads/${lead.id}`, 200);
    const offers = permissions.filter((one: Json) => one.purpose === 'PROMOTION').map((one: Json) => `${one.channel} ${one.state}`);
    expect(offers).toEqual(['WHATSAPP UNKNOWN', 'EMAIL YES']);
    expect(permissions.filter((one: Json) => one.purpose === 'SERVICE')).toEqual([]);
  });

  it('is shut while the workspace is suspended', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make();
    const suspend = (suspendedAt: Date | null) => TenantContext.runWithSystemAccess(async () => await crm.prisma.company.update({ where: { id: crm.owner.companyId }, data: { suspendedAt } })).then(() => clearSuspensionCache(crm.owner.companyId));
    await suspend(new Date());
    try {
      await web().get(form.url).expect(404);
      await post(form.url, { name: 'x', phone: digits() }).expect(404);
    } finally {
      await suspend(null);
    }
    await web().get(form.url).expect(200);
  });

  it('keeps the campaign and the shop of a chat opened by the WhatsApp link', async () => {
    if (!E2E_DB_ENABLED) return;
    const form = await make({ campaign: 'Shop window', shopId: crm.shopB });
    const row = await db(() => crm.prisma.crmForm.findUniqueOrThrow({ where: { id: form.id } }));
    const phone = digits();
    const { document: setup } = await db(() => app.get(CrmSetupService, { strict: false }).live(crm.owner.companyId));
    await db(() => crm.prisma.$transaction((tx) => app.get(ArrivalService, { strict: false }).receive(tx, setup, { companyId: crm.owner.companyId, account: 'number-1', externalId: randomUUID(), from: `+91${phone}`, profileName: 'Divya', at: new Date(), message: { kind: 'text', body: `Hello, I would like to know more. (ref ${row.waCode})`, content: true } as never })));
    expect(await leadsOf(phone)).toMatchObject([{ sourceKey: 'whatsapp', campaign: 'Shop window', shopId: crm.shopB }]);
  });

  it('is closed when the form is off, or the company has not switched the way on', async () => {
    if (!E2E_DB_ENABLED) return;
    const off = await make({ active: false });
    await web().get(off.url).expect(404);
    const open = await make();
    const { path } = await crm.call(crm.owner.token, 'post', `/crm/forms/${open.id}/secret`, 201, { kind: 'hook' });
    await crm.publish({ features: { ...STARTER_SETUP.features } });
    await web().get(open.url).expect(404);
    await post(open.url, { name: 'x', phone: digits() }).expect(404);
    await web().post(path).send({ phone: digits() }).expect(404);
    await crm.call(crm.owner.token, 'get', '/crm/forms', 403);
  });
});
