/** The people of a company, who was invited, and what each role holds (hooks/use-people). */
import { list, moment, one, text, z, type Answer } from './shape';

const shop = z.nullable(z.object({ id: text, shopName: text }));
/** `role` and `shop` are those in this company. `membershipUpdatedAt` also moves when the person opens the company. */
const person = z.object({ id: text, name: text, email: text, isActive: z.boolean(), role: z.object({ name: text }), shop, membershipUpdatedAt: z.nullable(moment) });
export const personList = list('people.list', '/users', person, 'whole');
export const personOne = one('people.one', 'GET', '/users/:id', person);

/** With the rights that the company has given each role. */
export const roleList = list('people.roles', '/users/roles/list', z.object({ name: text, permissions: z.array(text) }), 'whole');

/** Who was invited and has not come yet. Nobody has invited them once that person has left the company. */
export const invitationList = list(
  'people.invitations',
  '/users/invitations',
  z.object({ id: text, email: text, name: z.nullable(text), role: z.object({ name: text }), shop, invitedBy: z.nullable(z.object({ name: text })), invitedAt: moment, expiresAt: moment }),
  'whole',
);
export const inviteCreate = one('people.invite', 'POST', '/users/invite', z.object({ id: text, email: text, expiresAt: moment }));

/** The shops beside the home shop. A role there is null where the person's own counts. */
export const shopAccess = one('people.shops', 'GET', '/users/:id/shop-access', z.object({ grants: z.array(z.object({ shopId: text, shopName: text, role: z.nullable(text) })) }));

export type PersonAnswer = Answer<typeof personOne>;
export type InvitationAnswer = Answer<typeof invitationList>;
export type ShopAccessAnswer = Answer<typeof shopAccess>;
