import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type { InvitationAnswer, PersonAnswer } from '@/contracts/people';
import { clashesOf, typedOver } from '@/lib/kit/form-values';
import { isKeptOnPhone } from '@/lib/persisted-keys';
import { peopleKeys } from '@/lib/query-keys';
import {
  alreadyHere, choicesThere, emptyInvite, fullText, givesRoles, grantsBody, grantsOf, homeShopHint, homeShops, invitationTo, invitedText, inviteBody, inviteOf, inviteProblems, inviteQuestion, inviteRefusal, isEmptyInvite,
  joinedGrants, meanwhilePlace, needsOtherSignIn, openUntil, OWNER_GIVES, peopleRows, personFacts, personHint, personLine, personWith, placeBody, placeQuestion, roleChoices, roleHint, rolesToGive, roleThere, roleTitle, seatsOf, seatsText,
  seesPay, shopsToTick, signInRefusal, toInvitation, toOtherShops, toPerson, withGrant, type Invitation, type Person, type Role,
} from './people';

const shop = (id: string) => ({ id, shopName: `${id} shop` });
const SHOPS = [shop('main'), shop('town')];
/** As the server lists them, by their names. Its Admin holds everything but pay. */
const ROLES: Role[] = [
  { name: 'ACCOUNTANT', permissions: ['accounting:read', 'payroll:read'] },
  { name: 'ADMIN', permissions: ['user:manage', 'settings:write'] },
  { name: 'OWNER', permissions: ['user:manage', 'payroll:manage'] },
  { name: 'SALES', permissions: ['shop:read'] },
  { name: 'VENDOR', permissions: [] },
  { name: 'VIEWER', permissions: ['shop:read'] },
];

const ravi = (more: Partial<Person> = {}): Person => ({ id: 'ravi', name: 'Ravi', email: 'ravi@shop.in', isActive: true, role: 'SALES', shopId: 'main', shopName: 'main shop', version: 'v1', ...more });
const invited = (more: Partial<Invitation> = {}): Invitation => ({
  id: 'i1', email: 'anil@shop.in', name: null, role: 'SALES', shopId: 'town', shopName: 'town shop', invitedBy: 'Meena', invitedAt: '2027-01-02T04:30:00.000Z', expiresAt: '2027-01-05T04:30:00.000Z', ...more,
});
type Looking = Parameters<typeof personFacts>[1];
const looking = (role = 'OWNER', more: Partial<Looking> = {}): Looking => ({ me: { id: 'me', role }, roles: ROLES, shops: ['main', 'town'], mayChangeLogins: true, seats: null, ...more });

describe('what is read of the server', () => {
  it('leaves out what is not shown, such as a phone number', () => {
    const raw = { id: 'a', name: 'Asha', email: 'asha@shop.in', isActive: false, role: { name: 'VIEWER' }, shop: shop('main'), membershipUpdatedAt: '2027-01-02T00:00:00Z', phone: '98400 12345' } as PersonAnswer;
    expect(toPerson(raw)).toEqual({ id: 'a', name: 'Asha', email: 'asha@shop.in', isActive: false, role: 'VIEWER', shopId: 'main', shopName: 'main shop', version: '2027-01-02T00:00:00Z' });
  });

  it('shows no address that the server has made up for a login without one', () => {
    expect(toPerson({ email: 'u-123@no-email.invalid' } as PersonAnswer).email).toBeNull();
    const server = readFileSync(path.resolve(__dirname, '../../../api/src/common/auth/no-email.ts'), 'utf8');
    expect(server).toContain("'@no-email.invalid'");
  });

  it('goes on without what is missing', () => {
    expect(toInvitation({ id: 'i', email: 'x@y.in', shop: null, invitedBy: null } as InvitationAnswer)).toMatchObject({ name: null, role: '', shopId: '', invitedBy: null });
    expect([toOtherShops({}), toOtherShops({ grants: [{ shopId: 'town', shopName: 'town shop', role: null }] })]).toEqual([[], [{ shopId: 'town', shopName: 'town shop', role: '' }]]);
  });

  it('is never written to the phone', () => {
    for (const key of [peopleKeys.list(), peopleKeys.invitations(), peopleKeys.roles(), peopleKeys.person('a'), peopleKeys.shops('a')]) expect(isKeptOnPhone(key)).toBe(false);
  });
});

describe('the roles', () => {
  it('that only the Owner gives are those of the server', () => {
    const catalog = readFileSync(path.resolve(__dirname, '../../../api/src/common/auth/permission-catalog.ts'), 'utf8');
    const [, listed] = /OWNER_GRANTED_PERMISSIONS = \[([^\]]*)\]/.exec(catalog) ?? [];
    expect([...(listed ?? '').matchAll(/'([^']+)'/g)].map(([, name]) => name)).toEqual([...OWNER_GIVES]);
  });

  it('are given by the Owner, and by an Admin but for the Owner and whatever sees pay', () => {
    expect(rolesToGive(ROLES, 'OWNER')).toEqual(['OWNER', 'ADMIN', 'ACCOUNTANT', 'SALES', 'VIEWER']);
    expect(rolesToGive(ROLES, 'ADMIN')).toEqual(['ADMIN', 'SALES', 'VIEWER']);
    // The company has changed what the roles hold.
    const changed = ROLES.map((role) => (role.name === 'ACCOUNTANT' ? { ...role, permissions: [] } : role.name === 'SALES' ? { ...role, permissions: ['attendance:private'] } : role));
    expect(rolesToGive(changed, 'ADMIN')).toEqual(['ADMIN', 'ACCOUNTANT', 'VIEWER']);
  });

  it('are given by nobody else, and by nobody while they are not known', () => {
    expect([rolesToGive(ROLES, 'INVENTORY_MANAGER'), rolesToGive(undefined, 'OWNER'), givesRoles('SALES')]).toEqual([[], [], false]);
    expect([seesPay(undefined, 'SALES'), seesPay(undefined, 'OWNER'), seesPay([{ name: 'SALES', permissions: ['*'] }], 'SALES')]).toEqual([undefined, true, true]);
  });

  it('have the titles of the website', () => {
    expect(['INVENTORY_MANAGER', 'VIEWER', 'VENDOR', 'SHOP_USER'].map(roleTitle)).toEqual(['Inventory manager', 'Viewer / auditor', 'Vendor / supplier', 'Warehouse staff']);
    const website = readFileSync(path.resolve(__dirname, '../../../web/src/lib/system-roles.ts'), 'utf8');
    const titles = [...website.matchAll(/name: '([A-Z_]+)',\s*title: '([^']+)'/g)];
    expect(titles.length).toBeGreaterThan(9);
    for (const [, name, title] of titles) expect(roleTitle(name)).toBe(title);
  });

  it('each say what they are for, and whoever has one that somebody else gives keeps it in the field', () => {
    const choices = roleChoices(rolesToGive(ROLES, 'ADMIN'), 'ACCOUNTANT');
    expect(choices.map(({ value }) => value)).toEqual(['ACCOUNTANT', 'ADMIN', 'SALES', 'VIEWER']);
    expect(choices.every(({ description }) => Boolean(description))).toBe(true);
    expect(roleChoices(['SALES'], 'SALES')).toHaveLength(1);
    expect([roleHint('SALES'), roleHint('')]).toEqual([expect.stringMatching(/cannot make one or use the till\. What a role may do/), 'What a role may do is set on the website.']);
  });

  it('of the whole company start in the home shop, and the others work in it', () => {
    expect([homeShopHint('ACCOUNTANT'), homeShopHint('SALES'), homeShopHint('')]).toEqual([expect.stringMatching(/all shops/), undefined, undefined]);
  });
});

describe('the places in the plan', () => {
  const plan = (used: number, limit: number | null) => ({ limits: { users: limit, branches: 1, products: 1 }, usage: { users: used, branches: 1, products: 1 } });

  it('are said only to whoever was told both numbers', () => {
    expect([seatsText(seatsOf(plan(4, 6))), seatsText(seatsOf(plan(1, null))), seatsText(seatsOf({})), seatsText(seatsOf(null))]).toEqual(['4 of 6 users', '1 user', undefined, undefined]);
  });

  it('are taken at the limit, and above it once the plan is a smaller one', () => {
    expect([fullText(seatsOf(plan(5, 6))), fullText(seatsOf(plan(99, null))), fullText(null)]).toEqual([null, null, null]);
    expect(fullText(seatsOf(plan(6, 6)))).toBe('Your plan has 6 users, and all are taken. Switch somebody off first.');
    expect(fullText(seatsOf(plan(3, 1)))).toMatch(/^Your plan has 1 user, and that place is taken/);
  });
});

describe('the list', () => {
  const people = [ravi(), ravi({ id: 'asha', name: 'Asha', email: 'asha@shop.in' }), ravi({ id: 'old', name: 'Mohan', email: null, isActive: false })];
  const ids = (asked: Parameters<typeof peopleRows>[2]) => peopleRows(people, [invited()], asked).map(({ id }) => id);

  it('has the people by their name, and then who was invited', () => {
    expect(ids({})).toEqual(['asha', 'old', 'ravi', 'i1']);
  });

  it('shows one part of them', () => {
    expect([ids({ state: 'ACTIVE' }), ids({ state: 'OFF' }), ids({ state: 'INVITED' })]).toEqual([['asha', 'ravi'], ['old'], ['i1']]);
  });

  it('finds a name or an address, by every word', () => {
    expect([ids({ search: 'SHOP.in' }), ids({ search: 'ravi shop' }), ids({ search: 'anil' }), ids({ search: 'ravi asha' })]).toEqual([['asha', 'ravi', 'i1'], ['ravi'], ['i1'], []]);
  });

  it('says the role and the shop', () => {
    expect([personLine(ravi()), personLine(ravi({ shopName: '' }))]).toEqual(['Sales · main shop', 'Sales']);
    expect([openUntil('2020-01-05T04:30:00.000Z'), openUntil('')]).toEqual(['open until 10:00, 5 Jan', 'open']);
  });
});

describe('one person', () => {
  const facts = (person: Partial<Person>, now: Looking) => personFacts(ravi(person), now);

  it('is changed by the Owner and by an Admin', () => {
    for (const role of ['OWNER', 'ADMIN']) expect(facts({}, looking(role))).toMatchObject({ mayManage: true, change: 'role-or-shop', hasOtherShops: true });
    expect(personHint(ravi(), looking())).toBeNull();
  });

  it('is not oneself, nor an Owner for an Admin', () => {
    expect(facts({ id: 'me' }, looking())).toMatchObject({ mayManage: false, change: null, hasOtherShops: false });
    expect(personHint(ravi({ id: 'me' }), looking())).toMatch(/This is you/);
    expect(facts({ role: 'OWNER' }, looking('ADMIN'))).toMatchObject({ mayManage: false, change: null });
    expect(personHint(ravi({ role: 'OWNER' }), looking('ADMIN'))).toMatch(/Only an Owner/);
    expect(facts({ role: 'OWNER' }, looking('OWNER')).mayManage).toBe(true);
  });

  it('gets another role only from whoever gives roles, and another shop only where there is one', () => {
    expect(facts({}, looking('INVENTORY_MANAGER')).change).toBe('shop');
    expect(facts({}, looking('INVENTORY_MANAGER', { shops: ['main'] })).change).toBeNull();
    expect(facts({}, looking('OWNER', { shops: ['main'] }))).toMatchObject({ change: 'role', hasOtherShops: false });
    // Their home shop was closed, and one is left.
    expect(facts({ shopId: 'closed' }, looking('OWNER', { shops: ['main'] }))).toMatchObject({ change: 'role-or-shop', hasOtherShops: true });
  });

  it('has other shops only when the role is bound to shops, and only for somebody of the whole company', () => {
    expect(facts({ role: 'ACCOUNTANT' }, looking()).hasOtherShops).toBe(false);
    expect(facts({}, looking('SALES')).hasOtherShops).toBe(false);
  });

  it('who sees pay is switched on by the Owner', () => {
    const off = { role: 'ACCOUNTANT', isActive: false };
    expect([facts(off, looking('ADMIN')).canSwitchOn, facts(off, looking()).canSwitchOn, facts({ isActive: false }, looking('ADMIN')).canSwitchOn]).toEqual([false, true, true]);
    expect(personHint(ravi(off), looking('ADMIN'))).toMatch(/salaries/);
    // Not while it is not known what the role holds.
    expect(facts(off, looking('ADMIN', { roles: undefined })).canSwitchOn).toBe(false);
  });

  it('is not switched on while every place is taken, and it is said why', () => {
    const seats = { used: 6, limit: 6 };
    expect(facts({ isActive: false }, looking('OWNER', { seats })).canSwitchOn).toBe(false);
    expect([personHint(ravi({ isActive: false }), looking('OWNER', { seats })), personHint(ravi(), looking('OWNER', { seats }))]).toEqual([expect.stringMatching(/all are taken/), null]);
  });

  it('can still be moved to another shop by a sign-in that may not change logins, and it is said what is in the way', () => {
    const now = looking('OWNER', { mayChangeLogins: false });
    expect(facts({}, now)).toMatchObject({ mayManage: true, change: 'shop', hasOtherShops: true, canSwitchOn: false });
    expect(needsOtherSignIn(facts({}, now), now)).toBe(true);
    expect(needsOtherSignIn(facts({ id: 'me' }, now), now)).toBe(false);
    expect(needsOtherSignIn(facts({}, looking()), looking())).toBe(false);
    // Somebody who gives no roles misses nothing but switching on.
    const manager = looking('INVENTORY_MANAGER', { mayChangeLogins: false });
    expect([needsOtherSignIn(facts({}, manager), manager), needsOtherSignIn(facts({ isActive: false }, manager), manager)]).toEqual([false, true]);
    // The settings are not there yet, or are from before: the server says it.
    expect(facts({ isActive: false }, looking('OWNER', { mayChangeLogins: undefined })).canSwitchOn).toBe(true);
  });
});

describe('a refusal', () => {
  const refusal = (code: string) => ({ message: 'The words of the server', code, status: 403, fields: {}, noAnswer: false });

  it('for the way of signing in is known by its code', () => {
    expect(['SIGN_IN_OTHER_WAY', 'SIGN_IN_AGAIN', 'FORBIDDEN'].map((code) => signInRefusal(refusal(code)))).toEqual(['The words of the server', 'The words of the server', null]);
    expect(signInRefusal(null)).toBeNull();
  });

  it('about somebody who works only for HR says where that is changed', () => {
    expect(inviteRefusal(refusal('ALREADY_MEMBER'), undefined)?.message).toMatch(/works only for HR/);
    expect(inviteRefusal(refusal('ALREADY_MEMBER'), ravi())?.message).toBe('The words of the server');
    expect([inviteRefusal(refusal('CONFLICT'), undefined)?.message, inviteRefusal(null, undefined)]).toEqual(['The words of the server', null]);
  });
});

describe('an invitation', () => {
  const given = rolesToGive(ROLES, 'OWNER');
  const form = { email: ' anil@shop.in ', name: ' ', role: 'SALES', shopId: 'main' };

  it('sends what is filled in', () => {
    expect(inviteBody(form)).toEqual({ email: 'anil@shop.in', roleId: 'SALES', shopId: 'main' });
    expect(inviteBody({ ...form, name: ' Anil ' }).name).toBe('Anil');
  });

  it('is nothing worth keeping without an address or a name', () => {
    expect([isEmptyInvite(emptyInvite('main')), isEmptyInvite({ ...emptyInvite('main'), role: 'SALES' }), isEmptyInvite(form)]).toEqual([true, true, false]);
  });

  it('marks all that is wrong at once', () => {
    expect(Object.keys(inviteProblems(emptyInvite(''), { given, people: [] })).sort()).toEqual(['email', 'role', 'shopId']);
    expect(inviteProblems({ ...form, email: 'anil@' }, { given, people: [] })).toEqual({ email: 'Check the email address' });
    expect(inviteProblems(form, { given, people: undefined })).toEqual({});
    expect(inviteProblems({ ...form, role: 'ACCOUNTANT' }, { given: rolesToGive(ROLES, 'ADMIN'), people: [] })).toEqual({ role: 'Choose a role' });
  });

  it('is not for somebody who is here, also switched off', () => {
    const people = [ravi({ isActive: false })];
    expect(personWith(people, ' RAVI@shop.in')?.id).toBe('ravi');
    // Two without an address are not the same person.
    expect(personWith([ravi({ email: null })], '')).toBeUndefined();
    expect(Object.keys(inviteProblems({ ...form, email: 'Ravi@shop.in' }, { given, people }))).toEqual(['email']);
    expect([alreadyHere(ravi()), alreadyHere(people[0])]).toEqual(['Ravi is in your company already.', expect.stringMatching(/switched off/)]);
  });

  it('is asked about where a wrong address costs more, or where somebody was quicker', () => {
    const ask = (role: string, earlier?: Invitation) => inviteQuestion({ ...form, role }, { roles: ROLES, earlier });
    expect([ask('SALES'), ask('VIEWER')]).toEqual([null, null]);
    for (const role of ['OWNER', 'ADMIN', 'ACCOUNTANT']) expect(ask(role)?.title).toBe(`Send an invitation to anil@shop.in as ${roleTitle(role)}?`);
    const earlier = invitationTo([invited()], 'ANIL@shop.in');
    expect(ask('SALES', earlier)?.message).toBe('Meena invited this address on 2 Jan 2027. The link in that email stops working.');
    expect(ask('SALES', invited({ invitedBy: null }))?.message).toMatch(/^Somebody invited/);
  });

  it('is filled in to be sent again, but for a role that somebody else gives and a shop that was closed', () => {
    expect(inviteOf(invited({ name: 'Anil' }), given, SHOPS)).toEqual({ email: 'anil@shop.in', name: 'Anil', role: 'SALES', shopId: 'town' });
    expect(inviteOf(invited({ role: 'ACCOUNTANT', shopId: 'closed' }), rolesToGive(ROLES, 'ADMIN'), SHOPS)).toMatchObject({ name: '', role: '', shopId: '' });
  });

  it('says where it went and how long it is good for', () => {
    expect(invitedText({ email: 'anil@shop.in', expiresAt: '2020-01-05T04:30:00.000Z' })).toBe('Invitation sent to anil@shop.in. It is open until 10:00, 5 Jan.');
    expect(invitedText(null)).toBe('Invitation sent');
    // Found as the form opens: it is not the one that is about to be sent.
    expect(invitedText(null, true)).toBe('Your earlier invitation was sent');
  });
});

describe('another role or home shop', () => {
  it('sends only what was changed', () => {
    expect([placeBody({ role: 'VIEWER' }), placeBody({ shopId: 'town' }), placeBody({})]).toEqual([{ roleId: 'VIEWER' }, { shopId: 'town' }, {}]);
  });

  it('is asked about when the role is a strong one', () => {
    expect(placeQuestion('Ravi', { role: 'ADMIN' }, ROLES)?.title).toBe('Give Ravi the role Admin?');
    expect([placeQuestion('Ravi', { role: 'VIEWER' }, ROLES), placeQuestion('Ravi', { shopId: 'town' }, ROLES)]).toEqual([null, null]);
  });

  it('says what somebody else has made of it meanwhile', () => {
    expect(meanwhilePlace(['role', 'shopId'], { role: 'SALES', shopId: 'town' }, SHOPS)).toBe('Somebody else has changed this person meanwhile. The role is Sales now. The home shop is town shop now. Save yours over it?');
    expect(meanwhilePlace(['shopId'], { role: 'SALES', shopId: 'gone' }, SHOPS)).toMatch(/another one now/);
  });

  it('keeps a closed home shop on the list', () => {
    expect(homeShops(SHOPS, { shopId: 'old', shopName: 'Old' }).map(({ id }) => id)).toEqual(['main', 'town', 'old']);
    expect([homeShops(SHOPS, ravi()), homeShops(SHOPS, { shopId: '', shopName: '' })]).toEqual([SHOPS, SHOPS]);
  });
});

describe('the other shops', () => {
  const began = grantsOf([{ shopId: 'town', shopName: 'town shop', role: 'SHOP_USER' }, { shopId: 'north', shopName: 'north shop', role: '' }]);

  it('are the same however they are listed', () => {
    expect(JSON.stringify(began)).toBe(JSON.stringify({ north: '', town: 'SHOP_USER' }));
    expect(JSON.stringify(withGrant(withGrant(began, 'north', null), 'north', ''))).toBe(JSON.stringify(began));
  });

  it('are sent as a whole, as the server replaces them', () => {
    expect(grantsBody(withGrant(began, 'east', 'VIEWER'))).toEqual({ grants: [{ shopId: 'east', role: 'VIEWER' }, { shopId: 'north', role: null }, { shopId: 'town', role: 'SHOP_USER' }] });
  });

  it('keep what somebody else has changed beside them', () => {
    const typed = withGrant(began, 'town', null);
    const now = withGrant(began, 'west', 'SALES');
    expect(joinedGrants(typed, began, now)).toEqual({ north: '', west: 'SALES' });
    const joins = { grants: joinedGrants };
    expect(typedOver({ grants: typed }, { grants: began }, { grants: now }, joins)).toEqual({ grants: { north: '', west: 'SALES' } });
    expect(clashesOf({ grants: began }, { grants: now }, { grants: typed }, undefined, joins)).toEqual([]);
    // Both have changed the same shop.
    expect(clashesOf({ grants: began }, { grants: withGrant(began, 'town', 'VIEWER') }, { grants: typed }, undefined, joins)).toEqual(['grants']);
  });

  it('to tick are the open ones but the home shop, and a closed one that they still have', () => {
    const now = [{ shopId: 'old', shopName: 'Old', role: '' }, { shopId: 'town', shopName: 'town shop', role: '' }];
    expect(shopsToTick(SHOPS, now, 'main').map(({ id }) => id)).toEqual(['town', 'old']);
  });

  it('offer the roles of the website, and keep one that is no longer given', () => {
    expect(choicesThere('').map(({ label }) => label)).toEqual(['Same as their role', 'Viewer (look only)', 'Sales', 'Warehouse staff', 'Employee']);
    expect([choicesThere('SHOP_USER').at(-1), choicesThere('SALES').length, roleThere('SHOP_USER')]).toEqual([{ value: 'SHOP_USER', label: 'Shop user' }, 5, 'Shop user']);
  });
});
