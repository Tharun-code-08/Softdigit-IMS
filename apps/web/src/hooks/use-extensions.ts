import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { extensionRuntimeApi, extensionsApi } from '@/api/extensions';
import { useAuthStore } from '@/store/authStore';
import { useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

const tenantKey = () => {
  const user = useAuthStore.getState().user;
  return user?.companyId ?? user?.id ?? 'anon';
};

export const extensionKeys = {
  all: ['extensions'] as const,
  list: (tenant: string) => ['extensions', tenant, 'list'] as const,
  detail: (tenant: string, id: string) => ['extensions', tenant, 'detail', id] as const,
  audit: (tenant: string, id?: string) => ['extensions', tenant, 'audit', id ?? 'all'] as const,
  preview: (tenant: string, id: string) => ['extensions', tenant, 'uninstall-preview', id] as const,
  screen: (tenant: string, ext: string, screen: string) => ['extensions', tenant, 'screen', ext, screen] as const,
  records: (tenant: string, ext: string, entity: string) => ['extensions', tenant, 'records', ext, entity] as const,
  record: (tenant: string, ext: string, entity: string, id: string) => ['extensions', tenant, 'record', ext, entity, id] as const,
};

export function useExtensions() {
  return useQuery({ queryKey: extensionKeys.list(tenantKey()), queryFn: extensionsApi.list });
}

export function useExtensionDetail(extensionId: string | null) {
  return useQuery({
    queryKey: extensionKeys.detail(tenantKey(), extensionId ?? ''),
    queryFn: () => extensionsApi.detail(extensionId!),
    enabled: Boolean(extensionId),
  });
}

export function useExtensionAudit(extensionId?: string) {
  return useQuery({ queryKey: extensionKeys.audit(tenantKey(), extensionId), queryFn: () => extensionsApi.audit(extensionId) });
}

export function useUninstallPreview(extensionId: string | null) {
  return useQuery({
    queryKey: extensionKeys.preview(tenantKey(), extensionId ?? ''),
    queryFn: () => extensionsApi.uninstallPreview(extensionId!),
    enabled: Boolean(extensionId),
  });
}

/** Every lifecycle change: refreshes the extension views and the sidebar (`/me/config`). */
export function useExtensionMutation<A, R>(fn: (args: A) => Promise<R>, optimistic?: (args: A) => OptimisticPatch[]) {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: fn, optimistic,
    onSettled: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: extensionKeys.all }),
        queryClient.invalidateQueries({ queryKey: ['me-config'] }),
      ]);
    },
  });
}

export function useValidateManifest() {
  return useMutation({ mutationFn: (manifest: unknown) => extensionsApi.validate(manifest) });
}

export function useExtensionScreen(extensionId: string, screenKey: string) {
  return useQuery({
    queryKey: extensionKeys.screen(tenantKey(), extensionId, screenKey),
    queryFn: () => extensionRuntimeApi.screen(extensionId, screenKey),
    retry: false,
  });
}

export function useExtensionRecords(extensionId: string, entity: string | undefined, enabled: boolean) {
  return useQuery({
    queryKey: extensionKeys.records(tenantKey(), extensionId, entity ?? ''),
    queryFn: () => extensionRuntimeApi.list(extensionId, entity!),
    enabled: enabled && Boolean(entity),
  });
}

export function useExtensionRecord(extensionId: string, entity: string | undefined, id: string | null) {
  return useQuery({
    queryKey: extensionKeys.record(tenantKey(), extensionId, entity ?? '', id ?? ''),
    queryFn: () => extensionRuntimeApi.get(extensionId, entity!, id!),
    enabled: Boolean(entity && id),
  });
}

export function useRecordMutation<A, R>(fn: (args: A) => Promise<R>, optimistic?: (args: A) => OptimisticPatch[]) {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: fn, optimistic,
    onSettled: () => queryClient.invalidateQueries({ queryKey: extensionKeys.all }),
  });
}
