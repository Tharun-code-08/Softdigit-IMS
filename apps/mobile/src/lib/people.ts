/**
 * The people of a company: what each role is called and who may give it, the list with those who were invited, and the forms to
 * invite somebody, to change their role or home shop, and for the other shops they work in. Pure rules, tested in people.test.ts.
 */
import type { InvitationAnswer, PersonAnswer, ShopAccessAnswer } from '@/contracts/people';
import { roleLabel } from '@/lib/auth/workspace-rules';
import type { FieldErrors, Refusal } from '@/lib/errors';
import { instantText } from '@/lib/format';
import type { PersonChange, PersonFacts } from '@/lib/kit/actions/person';
import { companyToday, timeOn } from '@/lib/kit/clock';
import type { Status } from '@/lib/kit/status';
import type { Question } from '@/lib/kit/step-rules';
import type { MePlan } from '@/lib/plan-facts';
import { isEmail } from '@/lib/supplier-form';
import { isBoundToShops } from '@/lib/working-shop';

// What the server sends. Only what is shown is carried into the app: it also has phone numbers.

export type Person = {
  id: string;
  name: string;
  /** Null for a login that was made with a mobile number only. */
  email: string | null;
  isActive: boolean;
  role: string;
  shopId: string;
  shopName: string;
  /** Of their place in this company. It also moves when they open the company, so what counts is compared itself. */
  version: string;
};
export type Invitation = { id: string; email: string; name: string | null; role: string; shopId: string; shopName: string; invitedBy: string | null; invitedAt: string; expiresAt: string };
export type Role = { name: string; permissions: string[] };
type Shop = { id: string; shopName: string };
/** A shop beside the home shop. `role` is '' where the person's own counts. */
export type OtherShop = { shopId: string; shopName: string; role: string };

/** The address that the server gives a login without one. No mail can reach it. */
const NO_EMAIL = '@no-email.invalid';

export function toPerson(raw: PersonAnswer): Person {
  const email = raw.email ?? '';
  return {
    id: raw.id ?? '',
    name: raw.name ?? '',
    email: email && !email.toLowerCase().endsWith(NO_EMAIL) ? email : null,
    isActive: raw.isActive !== false,
    role: raw.role?.name ?? '',
    shopId: raw.shop?.id ?? '',
    shopName: raw.shop?.shopName ?? '',
    version: raw.membershipUpdatedAt ?? '',
  };
}
export const toInvitation = (raw: InvitationAnswer): Invitation => ({
  id: raw.id ?? '',
  email: raw.email ?? '',
  name: raw.name || null,
  role: raw.role?.name ?? '',
  shopId: raw.shop?.id ?? '',
  shopName: raw.shop?.shopName ?? '',
  invitedBy: raw.invitedBy?.name ?? null,
  invitedAt: raw.invitedAt ?? '',
  expiresAt: raw.expiresAt ?? '',
});
export const toOtherShops = (raw: ShopAccessAnswer): OtherShop[] => (raw.grants ?? []).map(({ shopId, shopName, role }) => ({ shopId, shopName, role: role ?? '' }));

// Roles

/** In the order of the website. A supplier gets the role of the supplier's portal there. */
const OFFERED = ['OWNER', 'ADMIN', 'INVENTORY_MANAGER', 'PURCHASE_MANAGER', 'ACCOUNTANT', 'SALES', 'EMPLOYEE', 'WAREHOUSE_STAFF', 'SUPERVISOR', 'VIEWER'];
/** As the roles come. The company can change them, which `ROLE_NOTE` says. */
const WHAT: Record<string, string> = {
  OWNER: 'Everything, also the plan.',
  ADMIN: 'Everything but the plan and salaries.',
  INVENTORY_MANAGER: 'Stock, buying, the till and bills in all shops.',
  PURCHASE_MANAGER: 'Suppliers and purchase orders.',
  ACCOUNTANT: 'The books, payments, GST, and what staff are paid.',
  SALES: 'Goods going out and leads in their shop. Sees bills, but cannot make one or use the till.',
  EMPLOYEE: 'Sees products, bills and customers in their shop, and changes nothing.',
  WAREHOUSE_STAFF: 'Receiving, issuing and counting in their shop.',
  SUPERVISOR: 'Stock, buying and the till of a guest house.',
  VIEWER: 'Looks at everything in their shop, and changes nothing.',
};
export const ROLE_NOTE = 'What a role may do is set on the website.';

/** The website's names. */
export function roleTitle(role: string): string {
  if (role === 'VIEWER') return 'Viewer / auditor';
  if (role === 'VENDOR') return 'Vendor / supplier';
  return roleLabel(role === 'SHOP_USER' ? 'WAREHOUSE_STAFF' : role);
}

/** The rights that only the Owner gives: salaries, bank numbers, and the photos of check-ins. Checked against the server in people.test.ts. */
export const OWNER_GIVES: readonly string[] = ['employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'];
/** Undefined while the roles are not known. */
export function seesPay(roles: readonly Role[] | undefined, role: string): boolean | undefined {
  if (role === 'OWNER') return true;
  if (!roles) return undefined;
  const held = roles.find(({ name }) => name === role)?.permissions ?? [];
  return held.some((permission) => permission === '*' || OWNER_GIVES.includes(permission));
}

const isOwner = (role: string) => role === 'OWNER';
/** Only they give a role, and so only they invite, whatever else a role was given. */
export const givesRoles = (myRole: string): boolean => isOwner(myRole) || myRole === 'ADMIN';

/** The roles that somebody may give, out of those that the company has. */
export function rolesToGive(roles: readonly Role[] | undefined, myRole: string): string[] {
  if (!roles || !givesRoles(myRole)) return [];
  return OFFERED.filter((name) => roles.some((role) => role.name === name) && (isOwner(myRole) || !seesPay(roles, name)));
}
/** For the field of a form. `now`: the role that the person has, which stays on the list when somebody else has to give it. */
export const roleChoices = (given: readonly string[], now?: string) =>
  [...(now && !given.includes(now) ? [now] : []), ...given].map((role) => ({ value: role, label: roleTitle(role), description: WHAT[role] }));
export const roleHint = (role: string): string => [WHAT[role], ROLE_NOTE].filter(Boolean).join(' ');

/** With these a wrong address is a stranger in all of the company, or with the salaries. */
const isStrong = (roles: readonly Role[] | undefined, role: string) => givesRoles(role) || seesPay(roles, role) === true;

export const ALL_SHOPS = 'This role works in all shops. The home shop is where they start.';
export const homeShopHint = (role: string): string | undefined => (role && !isBoundToShops(role) ? ALL_SHOPS : undefined);

// Places in the plan

type Seats = { used: number; limit: number | null };
/** Somebody is counted while they are switched on. Null for who is not told, which is everybody but the Owner. */
export function seatsOf(plan: Pick<MePlan, 'limits' | 'usage'> | null | undefined): Seats | null {
  const limit = plan?.limits?.users;
  const used = plan?.usage?.users;
  return typeof used === 'number' && limit !== undefined ? { used, limit } : null;
}
const users = (many: number) => `${many} ${many === 1 ? 'user' : 'users'}`;
export function seatsText(seats: Seats | null): string | undefined {
  if (!seats) return undefined;
  return seats.limit === null ? users(seats.used) : `${seats.used} of ${users(seats.limit)}`;
}
/** Why nobody can be added or switched on, or null. */
export function fullText(seats: Seats | null): string | null {
  if (!seats || seats.limit === null || seats.used < seats.limit) return null;
  return `Your plan has ${users(seats.limit)}, and ${seats.limit === 1 ? 'that place is' : 'all are'} taken. Switch somebody off first.`;
}

// The list

export const STATES = ['ACTIVE', 'OFF', 'INVITED'] as const;
export type PeopleState = (typeof STATES)[number];
export const STATE_CHIPS = [{ value: '', label: 'All' }, { value: 'ACTIVE', label: 'Active' }, { value: 'OFF', label: 'Switched off' }, { value: 'INVITED', label: 'Invited' }];

export type PeopleRow = { id: string; person: Person; invitation: null } | { id: string; person: null; invitation: Invitation };

/** People by their name, and after them whoever was invited, the newest first. */
export function peopleRows(people: readonly Person[], invitations: readonly Invitation[], { search = '', state }: { search?: string; state?: PeopleState }): PeopleRow[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean);
  const isFound = ({ name, email }: { name: string | null; email: string | null }) => {
    const said = `${name ?? ''} ${email ?? ''}`.toLowerCase();
    return words.every((word) => said.includes(word));
  };
  const shown = state === 'INVITED' ? [] : people.filter((person) => isFound(person) && (!state || person.isActive === (state === 'ACTIVE')));
  const invited = state && state !== 'INVITED' ? [] : invitations.filter(isFound);
  return [
    ...[...shown].sort((one, other) => one.name.localeCompare(other.name)).map((person): PeopleRow => ({ id: person.id, person, invitation: null })),
    ...invited.map((invitation): PeopleRow => ({ id: invitation.id, person: null, invitation })),
  ];
}

export const personStatus = (isActive: boolean): Status => (isActive ? { label: 'Active', tone: 'success' } : { label: 'Switched off', tone: 'default' });
export const INVITED: Status = { label: 'Invited', tone: 'info' };
export const personLine = ({ role, shopName }: Pick<Person, 'role' | 'shopName'>): string => [roleTitle(role), shopName].filter(Boolean).join(' · ');
/** "open until 10:00, 5 Jan" */
export const openUntil = (expiresAt: string): string => (Number.isNaN(Date.parse(expiresAt)) ? 'open' : `open until ${timeOn(companyToday(), expiresAt)}`);

// One person

type Looking = {
  me: { id: string; role: string };
  roles: readonly Role[] | undefined;
  /** The ids of the open shops that the one who looks may act in. */
  shops: readonly string[];
  /** False: this sign-in may not add or change a login (`mayChangeLogins` of the settings). */
  mayChangeLogins: boolean | undefined;
  seats: Seats | null;
};
/** There is another open shop for them than their home shop, which can be closed by now. */
export const hasAnotherShop = ({ shopId }: Pick<Person, 'shopId'>, shops: readonly string[]): boolean => shops.some((id) => id !== shopId);
/** A person with what the rules of their page go by (lib/kit/actions/person). */
export type PersonView = Person & PersonFacts;
export function personFacts(person: Person, { me, roles, shops, mayChangeLogins, seats }: Looking): PersonView {
  const mayManage = person.id !== me.id && (!isOwner(person.role) || isOwner(me.role));
  const canGive = givesRoles(me.role) && mayChangeLogins !== false;
  const canMove = hasAnotherShop(person, shops);
  const change: PersonChange | null = canMove ? (canGive ? 'role-or-shop' : 'shop') : canGive ? 'role' : null;
  const mayOpen = isOwner(me.role) || seesPay(roles, person.role) === false;
  return {
    ...person,
    mayManage,
    change: mayManage ? change : null,
    hasOtherShops: mayManage && canMove && isBoundToShops(person.role) && !isBoundToShops(me.role),
    canSwitchOn: mayOpen && mayChangeLogins !== false && fullText(seats) === null,
  };
}

/** Why a button is not there, in its place. */
export function personHint(person: Person, { me, roles, mayChangeLogins, seats }: Looking): string | null {
  if (person.id === me.id) return 'This is you. Your own role and shop are changed on the website.';
  if (isOwner(person.role) && !isOwner(me.role)) return 'Only an Owner can change an Owner.';
  if (person.isActive || mayChangeLogins === false) return null;
  if (!isOwner(me.role) && seesPay(roles, person.role)) return 'This login can see salaries. Only the Owner can switch it on.';
  return fullText(seats);
}
/** This sign-in is in the way of something that the person could do otherwise. */
export const needsOtherSignIn = ({ mayManage, isActive }: Pick<PersonFacts, 'mayManage' | 'isActive'>, { me, mayChangeLogins }: Pick<Looking, 'me' | 'mayChangeLogins'>): boolean =>
  mayManage && mayChangeLogins === false && (!isActive || givesRoles(me.role));

// Signed in with a mobile number, or long ago

export const OTHER_SIGN_IN = {
  title: 'Sign in another way first',
  /** The server says which of these it is only once it refuses. */
  text: 'You signed in with your mobile number, or a long time ago, or your sign-in came over from another phone. To invite somebody, to give a role or to switch somebody on, sign in with your email and password or with Google. No password yet? Use “Forgot password” on the sign-in page.',
} as const;
const SIGN_IN_CODES: ReadonlySet<string | undefined> = new Set(['SIGN_IN_OTHER_WAY', 'SIGN_IN_AGAIN']);
/** The words of the server where it refused for that, or null. */
export const signInRefusal = (refusal: Refusal | null): string | null => (refusal && SIGN_IN_CODES.has(refusal.code) ? refusal.message : null);

// Inviting

export type InviteForm = { email: string; name: string; role: string; shopId: string };
export type InviteBody = { email: string; name?: string; roleId: string; shopId: string };

export const emptyInvite = (shopId: string): InviteForm => ({ email: '', name: '', role: '', shopId });
export const isEmptyInvite = ({ email, name }: InviteForm): boolean => email.trim() === '' && name.trim() === '';
/** To send it again. A role that somebody else has to give stays open, and a shop that was closed meanwhile. */
export const inviteOf = ({ email, name, role, shopId }: Invitation, given: readonly string[], shops: readonly Shop[]): InviteForm => ({
  email, name: name ?? '', role: given.includes(role) ? role : '', shopId: shops.some(({ id }) => id === shopId) ? shopId : '',
});

/** The server finds a role by its name too. */
export const inviteBody = ({ email, name, role, shopId }: InviteForm): InviteBody => ({ email: email.trim(), ...(name.trim() ? { name: name.trim() } : {}), roleId: role, shopId });

const sameAddress = (one: string | null, other: string) => one !== null && one.toLowerCase() === other.trim().toLowerCase();
/** Who has this address in the company already, also switched off. */
export const personWith = (people: readonly Person[] | undefined, email: string): Person | undefined => people?.find((person) => sameAddress(person.email, email));
export const invitationTo = (invitations: readonly Invitation[] | undefined, email: string): Invitation | undefined => invitations?.find((invitation) => sameAddress(invitation.email, email));
export const alreadyHere = ({ name, isActive }: Person): string => (isActive ? `${name} is in your company already.` : `${name} is in your company, but switched off. Open them to switch them on.`);

export function inviteProblems({ email, role, shopId }: InviteForm, { given, people }: { given: readonly string[]; people: readonly Person[] | undefined }): FieldErrors {
  const known = personWith(people, email);
  return {
    ...(!isEmail(email.trim()) ? { email: email.trim() ? 'Check the email address' : 'Enter the email address' } : known ? { email: 'This person is here already' } : {}),
    ...(given.includes(role) ? {} : { role: 'Choose a role' }),
    ...(shopId ? {} : { shopId: 'Choose the home shop' }),
  };
}

/** Asked before it goes out, where a mistake costs more, or null. `earlier`: an open invitation to the same address. */
export function inviteQuestion({ email, role }: InviteForm, { roles, earlier }: { roles: readonly Role[] | undefined; earlier: Invitation | undefined }): Question | null {
  const message = [
    ...(isStrong(roles, role) ? [`${WHAT[role] ?? ''} Whoever opens the link in that email gets this role, so look at the address once more.`.trim()] : []),
    ...(earlier ? [`${earlier.invitedBy ?? 'Somebody'} invited this address on ${instantText(earlier.invitedAt)}. The link in that email stops working.`] : []),
  ];
  return message.length > 0 ? { title: `Send an invitation to ${email.trim()} as ${roleTitle(role)}?`, message: message.join(' '), confirmLabel: 'Send invitation', icon: 'mail-outline' } : null;
}
/** `isEarlier`: found for one of an earlier visit, which is not the one that the person is about to send. */
export function invitedText(sent: { email: string; expiresAt: string } | null, isEarlier = false): string {
  if (sent) return `Invitation sent to ${sent.email}. It is ${openUntil(sent.expiresAt)}.`;
  return isEarlier ? 'Your earlier invitation was sent' : 'Invitation sent';
}

/** For somebody who works for HR the server points to this list, but whoever works only for HR is not in it. */
export function inviteRefusal(refusal: Refusal | null, known: Person | undefined): Refusal | null {
  if (refusal?.code !== 'ALREADY_MEMBER' || known) return refusal;
  return { ...refusal, message: 'This person works only for HR. The Owner takes the HR role away under HR, Roles. Then invite them here.' };
}

// A change of the role or the home shop

export type PlaceForm = { role: string; shopId: string };
export const PLACE_LABELS: Record<keyof PlaceForm, string> = { role: 'Role', shopId: 'Home shop' };
export const placeOf = ({ role, shopId }: Person): PlaceForm => ({ role, shopId });
/** Only what was changed: the server takes any role that is sent for one that is to be given. */
export const placeBody = ({ role, shopId }: Partial<PlaceForm>) => ({ ...(role ? { roleId: role } : {}), ...(shopId ? { shopId } : {}) });
export function placeQuestion(name: string, { role }: Partial<PlaceForm>, roles: readonly Role[] | undefined): Question | null {
  if (!role || !isStrong(roles, role)) return null;
  return { title: `Give ${name} the role ${roleTitle(role)}?`, message: WHAT[role], confirmLabel: 'Give the role', icon: 'shield-checkmark-outline' };
}
/** "Somebody else has changed this person meanwhile. The role is Sales now." */
export function meanwhilePlace(clashes: readonly (keyof PlaceForm)[], now: PlaceForm, shops: readonly Shop[]): string {
  const said = clashes.map((name) => (name === 'role' ? `The role is ${roleTitle(now.role)} now.` : `The home shop is ${shops.find(({ id }) => id === now.shopId)?.shopName ?? 'another one'} now.`));
  return ['Somebody else has changed this person meanwhile.', ...said, 'Save yours over it?'].join(' ');
}
/** The shops to choose from. The home shop stays on the list after it was closed. */
export const homeShops = (shops: readonly Shop[], { shopId, shopName }: Pick<Person, 'shopId' | 'shopName'>): Shop[] =>
  shopId && !shops.some(({ id }) => id === shopId) ? [...shops, { id: shopId, shopName }] : [...shops];

// The other shops they work in

/** By the id of each shop, the role there. Always in the same order, so that two of them can be compared as they are written. */
export type Grants = Record<string, string>;
const inOrder = (grants: Grants): Grants => Object.fromEntries(Object.entries(grants).sort(([one], [other]) => (one < other ? -1 : 1)));

export const grantsOf = (shops: readonly OtherShop[]): Grants => inOrder(Object.fromEntries(shops.map(({ shopId, role }) => [shopId, role])));
/** `role` null: they no longer work there. */
export function withGrant(grants: Grants, shopId: string, role: string | null): Grants {
  const { [shopId]: _before, ...rest } = grants;
  return role === null ? inOrder(rest) : inOrder({ ...rest, [shopId]: role });
}
/** What was changed since `began`, over what it is `now`: a shop that somebody else has added stays. */
export function joinedGrants(typed: Grants, began: Grants, now: Grants): Grants {
  const changed = [...new Set([...Object.keys(typed), ...Object.keys(began)])].filter((shopId) => typed[shopId] !== began[shopId]);
  return changed.reduce((grants, shopId) => withGrant(grants, shopId, typed[shopId] ?? null), inOrder(now));
}
/** The server replaces the whole list, so all of it is sent: also a closed shop that nobody has touched. */
export const grantsBody = (grants: Grants) => ({ grants: Object.entries(grants).map(([shopId, role]) => ({ shopId, role: role || null })) });

/** The shops that can be ticked: the open ones, and a closed one that they still have. */
export function shopsToTick(open: readonly Shop[], now: readonly OtherShop[], homeShopId: string): Shop[] {
  const closed = now.filter(({ shopId }) => !open.some(({ id }) => id === shopId)).map(({ shopId, shopName }) => ({ id: shopId, shopName }));
  return [...open, ...closed].filter(({ id }) => id !== homeShopId);
}

const ROLES_THERE = ['VIEWER', 'SALES', 'WAREHOUSE_STAFF', 'EMPLOYEE'];
const SAME_ROLE = 'Same as their role';
export const roleThere = (role: string): string => (role === '' ? SAME_ROLE : role === 'VIEWER' ? 'Viewer (look only)' : roleLabel(role));
/** `began`: one that is no longer given stays on the list for whoever has it. */
export const choicesThere = (began: string | undefined) => ['', ...ROLES_THERE, ...(began && !ROLES_THERE.includes(began) ? [began] : [])].map((role) => ({ value: role, label: roleThere(role) }));
