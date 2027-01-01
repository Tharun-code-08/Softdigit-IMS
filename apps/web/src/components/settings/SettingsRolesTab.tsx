import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { CheckCircle2 } from '@/components/ui/icons';
import { api } from '@/api/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsGuestHouse } from '@/hooks/use-business-template';
import { useAuthStore } from '@/store/authStore';
import { refreshCurrentUser } from '@/lib/session';
import { hasPermission, OWNER_GRANTED_PERMISSIONS } from '@/lib/permissions';
import { cn } from '@/lib/cn';
import { getApiErrorMessage } from '@/lib/api-error';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { Skeleton } from '@/components/ui/skeleton';
import {
  SYSTEM_ROLES,
  rolesForTemplate,
  PERMISSION_MATRIX,
  PERMISSION_OPTIONS,
  PERMISSION_TITLES,
  type AccessLevel,
  type SystemRoleName,
} from '@/lib/system-roles';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';

function CapabilityIndicator({ level }: { level: AccessLevel }) {
  if (level === 'full') {
    return <span role="img" aria-label="Full access" title="Full access" className="inline-flex"><CheckCircle2 className="h-4 w-4 text-emerald-600 dark:text-emerald-400" /></span>;
  }
  if (level === 'partial') {
    return (
      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-500/15 text-[11px] font-bold text-amber-800 dark:text-amber-300" role="img" aria-label="Partial access" title="Partial access">
        P
      </span>
    );
  }
  return <span className="inline-block h-1.5 w-4 rounded bg-muted-foreground/30" role="img" aria-label="No access" />;
}

function MatrixCell({ level }: { level: AccessLevel }) {
  return (
    <div className="flex justify-center">
      {level === 'full' ? (
        <span className="h-2.5 w-2.5 rounded-full bg-emerald-500" role="img" aria-label="Full access" title="Full" />
      ) : level === 'partial' ? (
        <span className="h-2.5 w-2.5 rounded-full bg-amber-500" role="img" aria-label="Partial access" title="Partial" />
      ) : (
        <span className="h-2.5 w-2.5 rounded-full bg-muted-foreground/30" role="img" aria-label="No access" title="None" />
      )}
    </div>
  );
}

const matrixRoleLabels: Record<SystemRoleName, string> = {
  OWNER: 'Owner',
  ADMIN: 'Admin',
  INVENTORY_MANAGER: 'Inv. mgr',
  PURCHASE_MANAGER: 'Purch.',
  SALES: 'Sales',
  EMPLOYEE: 'Employee',
  WAREHOUSE_STAFF: 'Staff',
  VIEWER: 'Viewer',
  VENDOR: 'Vendor',
  ACCOUNTANT: 'Acct.',
  SUPERVISOR: 'Superv.',
};

type RolesView = 'roles' | 'matrix' | 'editor';

export function SettingsRolesTab() {
  const actor = useAuthStore((s) => s.user);
  // Editing roles is roles:manage (apps plan S8b); the API also refuses to grant permissions the editor lacks.
  const canEditPermissions = hasPermission(actor, 'roles:manage');
  const roleOrder = rolesForTemplate(useIsGuestHouse());
  const [view, setView] = useState<RolesView>('roles');
  const queryClient = useQueryClient();
  const rolesQuery = useQuery({
    queryKey: ['roles', 'permissions'],
    queryFn: async () => {
      const res = await api.get('/users/roles/list');
      return (res.data.data ?? []) as Array<{ name: string; permissions: string[] }>;
    },
  });
  const roleRows = rolesQuery.data ?? [];
  const [draftByRole, setDraftByRole] = useState<Record<string, string[]>>({});
  const [editingRole, setEditingRole] = useState<SystemRoleName | null>(null);

  const savePermissions = useOptimisticMutation({
    mutationFn: async ({ roleName, permissions }: { roleName: string; permissions: string[] }) => {
      const res = await api.patch(`/users/roles/${roleName}/permissions`, { permissions });
      return res.data.data;
    },
    optimistic: ({ roleName, permissions }) => patchIn(['roles', 'permissions'], (row) => row.name === roleName, { permissions }),
    onSuccess: async (_data, variables) => {
      // Sync: drop the local draft and re-read the saved permissions from the server.
      setDraftByRole((prev) => {
        const next = { ...prev };
        delete next[variables.roleName];
        return next;
      });
      await queryClient.invalidateQueries({ queryKey: ['roles', 'permissions'] });
      // If the signed-in user's own role changed, refresh their session so the
      // sidebar nav and feature gates update live (no re-login required).
      if (actor?.role && variables.roleName === actor.role) {
        await refreshCurrentUser();
      }
      toast.success('Role permissions updated');
      setEditingRole(null);
    },
    onError: (err: unknown) => {
      toast.error(getApiErrorMessage(err, 'Failed to update permissions'));
    },
  });

  const backendByName = new Map(roleRows.map((r) => [r.name, r.permissions]));
  const permissionGroups = PERMISSION_OPTIONS.reduce<Record<string, string[]>>((acc, perm) => {
    const [group] = perm.split(':');
    if (!acc[group]) acc[group] = [];
    acc[group].push(perm);
    return acc;
  }, {});
  const formatPermission = (perm: string) => PERMISSION_TITLES[perm] ?? perm.replace(':', ' · ').replace(/_/g, ' ');
  const views: Array<{ value: RolesView; label: string }> = [
    { value: 'roles', label: 'System roles' },
    { value: 'matrix', label: 'Permission matrix' },
    ...(canEditPermissions ? [{ value: 'editor' as const, label: 'Advanced editor' }] : []),
  ];

  return (
    // One view at a time (roles, the matrix or the editor), so each fits on one screen.
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-lg border border-border bg-card p-1" role="group" aria-label="Roles view">
          {views.map((option) => (
            <button
              key={option.value}
              type="button"
              aria-pressed={view === option.value}
              onClick={() => setView(option.value)}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                view === option.value ? 'bg-accent text-primary' : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="text-sm text-muted-foreground">
          Predefined access tiers for your organisation. The account creator is assigned Owner.
        </p>
      </div>

      {view === 'roles' && (
      <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
        {SYSTEM_ROLES.filter((role) => roleOrder.includes(role.name)).map((role) => {
          const Icon = role.icon;
          return (
            <Card
              key={role.name}
              className={cn(
                'overflow-hidden border-border/80',
                role.name === 'OWNER' && 'ring-2 ring-emerald-200',
              )}
            >
              <CardHeader className="p-4 pb-2">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div
                      className={cn(
                        'flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border',
                        role.iconClass,
                      )}
                    >
                      <Icon className="h-4 w-4" />
                    </div>
                    <div>
                      <CardTitle className="text-sm">{role.title}</CardTitle>
                      <p className="mt-0.5 text-xs leading-snug text-muted-foreground">{role.description}</p>
                    </div>
                  </div>
                  <Badge variant="outline" className={cn('shrink-0 border', role.accessBadgeClass)}>
                    {role.accessTier}
                  </Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-1.5 p-4 pt-0">
                {role.capabilities.map((cap) => (
                  <div key={cap.label} className="flex items-center justify-between gap-2 text-xs">
                    <span className="text-muted-foreground">{cap.label}</span>
                    <CapabilityIndicator level={cap.level} />
                  </div>
                ))}
              </CardContent>
            </Card>
          );
        })}
      </div>
      )}

      {view === 'matrix' && (
      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Permission matrix</CardTitle>
          <p className="text-sm font-normal text-muted-foreground">
            Green = full access, amber = partial, grey = none.
          </p>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          <Table className="permission-matrix" data-mobile="scroll">
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[180px] max-md:min-w-[140px]">Permission</TableHead>
                {roleOrder.map((roleName) => (
                  <TableHead key={roleName} className="text-center text-xs">
                    <abbr title={SYSTEM_ROLES.find((r) => r.name === roleName)?.title ?? roleName} className="no-underline">{matrixRoleLabels[roleName]}</abbr>
                  </TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {PERMISSION_MATRIX.map((row) => (
                <TableRow key={row.id}>
                  <TableCell className="text-sm">{row.label}</TableCell>
                  {roleOrder.map((roleName) => (
                    <TableCell key={roleName} className="text-center">
                      <MatrixCell level={row.levels[roleName]} />
                    </TableCell>
                  ))}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      )}

      {view === 'editor' && canEditPermissions && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Advanced permission editor</CardTitle>
            <p className="text-sm font-normal text-muted-foreground">
              Every permission, A to Z: tick what each role may do in your organisation (optional). Owner and Admin
              always keep their full access.
            </p>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {roleOrder.filter((roleName) => roleName !== 'OWNER' && roleName !== 'ADMIN').map((roleName) => {
                const def = SYSTEM_ROLES.find((r) => r.name === roleName);
                return (
                  <Button
                    key={roleName}
                    size="sm"
                    variant={editingRole === roleName ? 'default' : 'outline'}
                    aria-pressed={editingRole === roleName}
                    onClick={() => setEditingRole(roleName)}
                  >
                    {def?.title ?? roleName}
                    {draftByRole[roleName] ? <span className="ml-1 text-xs opacity-80">(unsaved)</span> : null}
                  </Button>
                );
              })}
            </div>
            {rolesQuery.isError ? (
              <FormErrorBanner
                message={getApiErrorMessage(rolesQuery.error, 'Could not load the current role permissions.')}
                onRetry={() => void rolesQuery.refetch()}
              />
            ) : rolesQuery.isLoading ? (
              <div className="space-y-2" role="status" aria-label="Loading role permissions">
                <Skeleton className="h-24 w-full" />
                <Skeleton className="h-24 w-full" />
              </div>
            ) : editingRole && (
              <div className="space-y-3">
                {Object.entries(permissionGroups).sort(([a], [b]) => a.localeCompare(b)).map(([groupName, permissions]) => {
                  const currentPermissions =
                    draftByRole[editingRole] ?? backendByName.get(editingRole) ?? [];
                  return (
                    <div key={groupName} className="rounded-xl border border-border bg-card p-3">
                      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                        {groupName.replace(/_/g, ' ')}
                      </p>
                      <div className="grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                        {permissions.map((perm) => {
                          const checked = currentPermissions.includes(perm);
                          const ownerOnly = actor?.role !== 'OWNER' && !checked && OWNER_GRANTED_PERMISSIONS.includes(perm);
                          return (
                            <label
                              key={perm}
                              className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-muted/50"
                            >
                              <input
                                type="checkbox"
                                className="h-4 w-4 rounded border-border"
                                checked={checked}
                                disabled={ownerOnly}
                                onChange={(e) => {
                                  const next = e.target.checked
                                    ? [...currentPermissions, perm]
                                    : currentPermissions.filter((p) => p !== perm);
                                  setDraftByRole((prev) => ({
                                    ...prev,
                                    [editingRole]: Array.from(new Set(next)),
                                  }));
                                }}
                              />
                              {PERMISSION_TITLES[perm] ? (
                                <span className="min-w-0">
                                  <span className="block">{formatPermission(perm)}</span>
                                  <span className="block text-xs text-muted-foreground">{perm}</span>
                                </span>
                              ) : (
                                <span className="truncate">{formatPermission(perm)}</span>
                              )}
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
                <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-2 border-t border-border bg-card/95 py-3 backdrop-blur">
                  {draftByRole[editingRole] ? (
                    <span className="mr-auto text-sm text-muted-foreground">You have unsaved changes for this role.</span>
                  ) : null}
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={!draftByRole[editingRole] || savePermissions.isPending}
                    onClick={() =>
                      setDraftByRole((prev) => {
                        const next = { ...prev };
                        delete next[editingRole];
                        return next;
                      })
                    }
                  >
                    Discard changes
                  </Button>
                  <Button
                    size="sm"
                    onClick={() => {
                      const saved = backendByName.get(editingRole);
                      const perms = draftByRole[editingRole] ?? saved;
                      // Never send a list the server didn't give us: that would wipe the role.
                      if (!perms) return;
                      savePermissions.mutate({ roleName: editingRole, permissions: perms });
                    }}
                    disabled={!draftByRole[editingRole] || !rolesQuery.data}
                    loading={savePermissions.isPending}
                    loadingLabel="Saving…"
                  >
                    Save {SYSTEM_ROLES.find((r) => r.name === editingRole)?.title} permissions
                  </Button>
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
