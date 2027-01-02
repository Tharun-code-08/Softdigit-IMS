import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { patchIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type User = {
  id: string;
  name: string;
  email: string;
  avatarUrl?: string | null;
  role: {
    name: string;
  };
  shopId: string | null;
  shop: {
    id: string;
    shopNumber: string;
    shopName: string;
  } | null;
  isActive: boolean;
  createdAt: string;
};

export type CreateUserPayload = {
  name: string;
  email: string;
  password: string;
  roleId: string;
  shopId: string | null;
  isActive?: boolean;
};

export type UpdateUserPayload = Partial<Omit<CreateUserPayload, 'password'>> & {
  password?: string;
};

export type InviteUserPayload = {
  email: string;
  name?: string;
  roleId: string;
  shopId: string;
};

/** Somebody who was invited and has not come yet. */
export type OpenInvitation = {
  id: string;
  email: string;
  name: string | null;
  role: { id: string; name: string };
  shop: { id: string; shopNumber: string; shopName: string } | null;
  /** Null when whoever invited them is no longer in the company. */
  invitedBy: { id: string; name: string } | null;
  invitedAt: string;
  expiresAt: string;
};

export const userKeys = {
  all: ['users'] as const,
  lists: (tenant?: string | null) => [...userKeys.all, 'list', tenant ?? 'anon'] as const,
  detail: (tenant: string | null | undefined, id: string) => [...userKeys.all, 'detail', tenant ?? 'anon', id] as const,
  invitations: (tenant?: string | null) => [...userKeys.all, 'invitations', tenant ?? 'anon'] as const,
};

function currentTenantKey() {
  const user = useAuthStore.getState().user;
  return user?.companyId ?? user?.id ?? 'anon';
}

export function useUsers(enabled = true) {
  const tenant = currentTenantKey();
  return useQuery({
    queryKey: userKeys.lists(tenant),
    queryFn: async () => {
      const res = await api.get('/users');
      return res.data.data as User[];
    },
    enabled,
  });
}

export function useUser(id: string) {
  const tenant = currentTenantKey();
  return useQuery({
    queryKey: userKeys.detail(tenant, id),
    queryFn: async () => {
      const res = await api.get(`/users/${id}`);
      return res.data.data as User;
    },
    enabled: !!id,
  });
}

export function useCreateUser() {
  const qc = useQueryClient();
  const tenant = currentTenantKey();
  return useMutation({
    mutationFn: async (payload: CreateUserPayload) => {
      const res = await api.post('/users', payload);
      return res.data.data as User;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: userKeys.lists(tenant) });
    },
  });
}

export function useInviteUser() {
  const qc = useQueryClient();
  const tenant = currentTenantKey();
  return useMutation({
    mutationFn: async (payload: InviteUserPayload) => {
      const res = await api.post('/users/invite', payload);
      return res.data.data;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: userKeys.lists(tenant) });
    },
    // Also after a refusal: somebody else may have invited them meanwhile.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: userKeys.invitations(tenant) });
    },
  });
}

export function useOpenInvitations() {
  const tenant = currentTenantKey();
  return useQuery({
    queryKey: userKeys.invitations(tenant),
    queryFn: async () => apiData<OpenInvitation[]>(await api.get('/users/invitations')),
  });
}

export function useCancelInvitation() {
  const qc = useQueryClient();
  const tenant = currentTenantKey();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/users/invitations/${id}`);
    },
    // Also after a refusal: the person has joined meanwhile, and both lists have changed.
    onSettled: () => {
      qc.invalidateQueries({ queryKey: userKeys.invitations(tenant) });
      qc.invalidateQueries({ queryKey: userKeys.lists(tenant) });
    },
  });
}

/** Shuts somebody out of the company. Unlike every other change to a user it works after the plan has ended too. */
export function useSwitchOffUser() {
  const qc = useQueryClient();
  const tenant = currentTenantKey();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/users/${id}/switch-off`);
      return res.data.data as User;
    },
    optimistic: (id) => patchIn(userKeys.all, id, { isActive: false }),
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: userKeys.lists(tenant) });
      qc.invalidateQueries({ queryKey: userKeys.detail(tenant, id) });
    },
  });
}

export function useUpdateUser() {
  const qc = useQueryClient();
  const tenant = currentTenantKey();
  return useOptimisticMutation({
    mutationFn: async ({ id, ...payload }: UpdateUserPayload & { id: string }) => {
      const res = await api.patch(`/users/${id}`, payload);
      return res.data.data as User;
    },
    optimistic: ({ id, ...input }) => patchIn(userKeys.all, id, input),
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: userKeys.lists(tenant) });
      qc.invalidateQueries({ queryKey: userKeys.detail(tenant, variables.id) });
    },
  });
}

export function useDeleteUser() {
  const qc = useQueryClient();
  const tenant = currentTenantKey();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/users/${id}`);
      return res.data.data;
    },
    optimistic: (id) => removeIn(userKeys.lists(tenant), id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: userKeys.lists(tenant) });
    },
  });
}
