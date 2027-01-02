import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { invitationList, inviteCreate, personList, personOne, roleList, shopAccess, type InvitationAnswer, type PersonAnswer } from '@/contracts/people';
import { useInFront } from '@/hooks/use-in-front';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useShopScope } from '@/hooks/use-shop-scope';
import { answerOf, checked } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { grantsBody, placeBody, seatsOf, toInvitation, toOtherShops, toPerson, type Grants, type Invitation, type InviteBody, type OtherShop, type Person, type PlaceForm, type Role } from '@/lib/people';
import { peopleKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import { useAuthStore } from '@/store/authStore';

/** The people of the company. Nothing of them is written to the phone (lib/persisted-keys). All of it needs `user:manage`. */

const ROLES_FRESH_MS = 5 * 60_000;
/** The mail goes out before the server answers. */
const INVITE_MS = 60_000;

const rowsOf = (body: unknown): unknown[] => {
  const rows = unwrapData<unknown>(body);
  return Array.isArray(rows) ? rows : [];
};
const personPath = (id: string) => `/users/${encodeURIComponent(id)}`;

export async function readPeople(): Promise<Person[]> {
  const { data } = await api.get('/users');
  checked(personList, data);
  return rowsOf(data).map((raw) => toPerson(raw as PersonAnswer));
}
export function usePeople() {
  return useQuery({ queryKey: peopleKeys.list(), queryFn: readPeople, subscribed: useInFront(peopleKeys.list()) });
}

/** Who was invited and has not come yet, the newest first. */
export async function readInvitations(): Promise<Invitation[]> {
  const { data } = await api.get('/users/invitations');
  checked(invitationList, data);
  return rowsOf(data).map((raw) => toInvitation(raw as InvitationAnswer));
}
export function useInvitations() {
  return useQuery({ queryKey: peopleKeys.invitations(), queryFn: readInvitations, subscribed: useInFront(peopleKeys.invitations()) });
}

/** The roles of the company with the rights that it has given each. */
export function useRoles() {
  return useQuery({
    queryKey: peopleKeys.roles(),
    staleTime: ROLES_FRESH_MS,
    subscribed: useInFront(peopleKeys.roles()),
    queryFn: async (): Promise<Role[]> => {
      const { data } = await api.get('/users/roles/list');
      checked(roleList, data);
      return rowsOf(data).map((raw) => {
        const { name, permissions } = raw as Partial<Role>;
        return { name: name ?? '', permissions: permissions ?? [] };
      });
    },
  });
}

export const readPerson = async (id: string): Promise<Person> => toPerson(answerOf(personOne, (await api.get(personPath(id))).data));
export function usePerson(id: string) {
  return useQuery({ queryKey: peopleKeys.person(id), queryFn: () => readPerson(id), enabled: id !== '', subscribed: useInFront(peopleKeys.person(id)) });
}

/** The shops beside the home shop. Somebody of the whole company has none of them. */
export const readOtherShops = async (id: string): Promise<OtherShop[]> => toOtherShops(answerOf(shopAccess, (await api.get(`${personPath(id)}/shop-access`)).data));
export function useOtherShops(id: string, enabled: boolean) {
  return useQuery({ queryKey: peopleKeys.shops(id), queryFn: () => readOtherShops(id), enabled: enabled && id !== '', subscribed: useInFront(peopleKeys.shops(id)) });
}

// "Confirm it's you" is asked by the request client where the server wants it: for an invitation, a new role and switching on.

/** Sent once for each key: the same one again mails nobody twice. */
export async function postInvitation(body: InviteBody, key: string): Promise<{ id: string; email: string; expiresAt: string }> {
  const sent = answerOf(inviteCreate, (await api.post('/users/invite', body, { headers: idempotencyHeaders(key), timeout: INVITE_MS })).data);
  return { id: sent.id ?? '', email: sent.email ?? body.email, expiresAt: sent.expiresAt ?? '' };
}
export const cancelInvitation = (id: string, headers: Record<string, string>) => api.delete(`/users/invitations/${encodeURIComponent(id)}`, { headers });
export const patchPlace = (id: string, change: Partial<PlaceForm>) => api.patch(personPath(id), placeBody(change));
export const putOtherShops = (id: string, grants: Grants) => api.put(`${personPath(id)}/shop-access`, grantsBody(grants));
export const switchOn = (id: string, headers: Record<string, string>) => api.patch(personPath(id), { isActive: true }, { headers });
/** It has an address of its own, which the server takes also after the plan has ended. */
export const switchOff = (id: string, headers: Record<string, string>) => api.post(`${personPath(id)}/switch-off`, undefined, { headers });

/** After every change: both lists, and the settings, which say how many places of the plan are taken. The page of the person reads itself. */
export function useRefreshPeople(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [peopleKeys.list(), peopleKeys.invitations(), ['mobile-config']]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

/** Who looks at the people, and what the rules in lib/people go by. */
export function useLookingAtPeople() {
  const id = useAuthStore((state) => state.user?.id) ?? '';
  const role = useAuthStore((state) => state.user?.role) ?? '';
  const config = useMobileConfig({ passive: true }).data;
  const { data: roles } = useRoles();
  const { shops } = useShopScope();
  return useMemo(
    () => ({ me: { id, role }, roles, shops: shops.map((shop) => shop.id), mayChangeLogins: config?.mayChangeLogins, seats: seatsOf(config?.plan) }),
    [id, role, roles, shops, config],
  );
}
