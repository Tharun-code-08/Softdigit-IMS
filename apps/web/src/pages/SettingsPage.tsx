import { lazy, Suspense, useEffect, useMemo, useState, type ElementType } from 'react';
import { CompaniesListView } from './CompaniesPage';
import { PlantsListView } from './PlantsPage';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { formResolver } from '@/lib/form-resolver';
import { z } from 'zod';
import { toast } from 'sonner';
import {
  User as UserIcon,
  Store,
  Users as UsersIcon,
  Shield,
  Plus,
  ClipboardList,
  Pencil,
  Trash2,
  Eye,
  EyeOff,
  Send,
  Cookie,
  DatabaseBackup,
  SlidersHorizontal,
  Paintbrush,
  MessageCircle,
  Building2,
  MapPin,
  AlertTriangle,
  Link2,
} from '@/components/ui/icons';
import { api, applyAccessToken } from '@/api/client';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from '@/components/ui/tabs';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { SettingsSectionHeader } from '@/components/settings/SettingsSectionHeader';
import { useConfirm } from '@/hooks/use-confirm';
import { StatusBadge } from '@/components/shared/status-badge';
import { useIsGuestHouse } from '@/hooks/use-business-template';
import { useShops, useUpdateShop, type Shop } from '@/hooks/use-shops';
import { useProductCategories, useStockAccounts } from '@/hooks/use-product-categories';
import {
  useUsers,
  useCreateUser,
  useInviteUser,
  useUpdateUser,
  useSwitchOffUser,
  useDeleteUser,
  type User,
  type InviteUserPayload,
} from '@/hooks/use-users';
import { useAuthStore } from '@/store/authStore';
import { AppLayout } from '@/components/AppLayout';
import { CookiePreferencesTab } from '@/components/settings/CookiePreferencesTab';
import { SettingsMfaCard } from '@/components/settings/SettingsMfaCard';
import { SettingsGoogleCard } from '@/components/settings/SettingsGoogleCard';
import { SettingsRolesTab } from '@/components/settings/SettingsRolesTab';
import { SettingsBackupTab } from '@/components/settings/SettingsBackupTab';
import { SettingsWhatsAppTab } from '@/components/settings/SettingsWhatsAppTab';
import { SettingsCustomizationTab } from '@/components/settings/SettingsCustomizationTab';

// Loaded when opened: most people never need it (#195).
const SettingsIntegrationsTab = lazy(() => import('@/components/settings/integrations/SettingsIntegrationsTab'));
import { useSubscription } from '@/hooks/use-subscription';
import { backupsAllowed } from '@/lib/plans';
import {
  ANIMAL_AVATARS,
  animalAvatarByKind,
  animalAvatarForUser,
  getAnimalAvatarPreference,
  setAnimalAvatarPreference,
  type AnimalAvatarKind,
} from '@/lib/profile-avatar';
import { mapUserFormToCreatePayload, mapUserFormToUpdatePayload } from '@/lib/payload-mappers';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import type { AuthUser } from '@/store/authStore';
import { isOrgAdminUser, isShopScopedRole, roleDisplayLabel, worksOnlyForHr } from '@/lib/roles';
import {
  SYSTEM_ROLES,
  assignableRolesForActor,
} from '@/lib/system-roles';
import { useCompanies } from '@/hooks/use-companies';
import { passwordProblem } from '@/lib/password-policy';
import { AccountingSettingsCard } from '@/components/settings/AccountingSettingsCard';
import { apiData } from '@/lib/api-data';
import { UserInvitationsCard } from '@/components/settings/UserInvitationsCard';
import { UserShopAccessCard } from '@/components/settings/UserShopAccessCard';
import { ChangeEmailDialog } from '@/components/settings/ChangeEmailDialog';
import { EmailPreferencesCard } from '@/components/settings/EmailPreferencesCard';
import { InvoicePaperCard } from '@/components/settings/InvoicePaperCard';
import { uploadAssetUrl } from '@/lib/upload-url';

/** Same limit as the API (it shrinks logos to 512 px, so a large photo is fine). */
const LOGO_MAX_BYTES = 5 * 1024 * 1024;

const profileSchema = z.object({
  name: z.string().min(1, 'Name is required'),
});

const passwordSchema = z
  .object({
    currentPassword: z.string().min(1, 'Current password is required'),
    newPassword: z.string().superRefine((value, ctx) => {
      const problem = passwordProblem(value);
      if (problem) ctx.addIssue({ code: 'custom', message: problem });
    }),
    confirmPassword: z.string(),
  })
  .refine((d) => d.newPassword === d.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

const userFormSchema = z.object({
  name: z.string().min(1, 'Name is required'),
  email: z.string().email('Invalid email'),
  password: z.string().optional(),
  roleId: z.string().min(1, 'Role is required'),
  shopId: z.string().min(1, 'Shop is required'),
  isActive: z.boolean(),
});

type ProfileForm = z.infer<typeof profileSchema>;
type PasswordForm = z.infer<typeof passwordSchema>;
type UserFormValues = z.infer<typeof userFormSchema>;
const inviteFormSchema = z.object({
  email: z.string().email('Invalid email'),
  name: z.string().optional(),
  roleId: z.string().min(1, 'Role is required'),
  shopId: z.string().min(1, 'Shop is required'),
});
type InviteFormValues = z.infer<typeof inviteFormSchema>;

// --- Profile Tab ---

/** Read-only profile values: no fill and a dashed border, so they don't look like the editable Full name field. */
const READ_ONLY_FIELD = 'cursor-default border-dashed bg-transparent text-muted-foreground shadow-none focus-visible:ring-0';

function ProfileTab() {
  const nav = useNavigate();
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const clear = useAuthStore((s) => s.clear);

  const [avatarFile, setAvatarFile] = useState<File | null>(null);
  const [avatarPreview, setAvatarPreview] = useState<string | null>(null);
  const [showAnimalPicker, setShowAnimalPicker] = useState(false);

  useEffect(() => {
    if (!avatarFile) {
      setAvatarPreview(null);
      return;
    }
    const url = URL.createObjectURL(avatarFile);
    setAvatarPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [avatarFile]);

  const profileForm = useForm<ProfileForm>({
    resolver: formResolver(profileSchema),
    defaultValues: { name: user?.name ?? '' },
  });

  const profileQuery = useQuery({
    queryKey: ['auth', 'me'],
    queryFn: async () => {
      const res = await api.get('/auth/me');
      return res.data.data as NonNullable<typeof user>;
    },
    enabled: !!user,
    refetchOnMount: 'always',
  });

  const passwordForm = useForm<PasswordForm>({
    resolver: formResolver(passwordSchema),
    defaultValues: { currentPassword: '', newPassword: '', confirmPassword: '' },
  });

  const [changeEmailOpen, setChangeEmailOpen] = useState(false);
  const [showCurrentPw, setShowCurrentPw] = useState(false);
  const [showNewPw, setShowNewPw] = useState(false);

  useEffect(() => {
    if (!profileQuery.data) return;
    setUser(profileQuery.data);
  }, [profileQuery.data, setUser]);

  useEffect(() => {
    profileForm.reset({ name: user?.name ?? '' });
  }, [profileForm, user?.name]);

  const saveProfile = useMutation({
    mutationFn: async (values: ProfileForm) => {
      if (avatarFile) {
        const form = new FormData();
        form.append('name', values.name.trim());
        form.append('avatar', avatarFile);
        // Let axios set multipart boundary — manual Content-Type breaks uploads.
        const res = await api.patch<{
          data?: AuthUser;
        }>('/auth/profile', form);
        return apiData(res) as AuthUser;
      }
      const res = await api.patch<{ data?: AuthUser }>('/auth/profile', {
        name: values.name.trim(),
      });
      return apiData(res) as AuthUser;
    },
    onSuccess: (nextUser) => {
      setUser(nextUser);
      profileForm.reset({ name: nextUser.name });
      setAvatarFile(null);
      toast.success('Profile updated successfully.');
    },
    onError: (err: unknown) => {
      toast.error(getApiErrorMessage(err, 'Failed to update profile.'));
    },
  });

  const changePassword = useMutation({
    mutationFn: async (values: PasswordForm) => {
      await api.patch('/auth/password', {
        currentPassword: values.currentPassword,
        newPassword: values.newPassword,
      });
    },
    onSuccess: () => {
      passwordForm.reset();
      toast.success('Password changed. You will be logged out.');
      setTimeout(async () => {
        try {
          await api.post('/auth/logout');
        } catch {
          /* ok */
        }
        applyAccessToken(null);
        clear();
        nav('/login', { replace: true });
      }, 1500);
    },
    onError: (err: unknown) => {
      toast.error(getApiErrorMessage(err, 'Failed to change password.'));
    },
  });

  const avatar = animalAvatarForUser(user);
  const selectedAnimal = getAnimalAvatarPreference(user);

  const handleAnimalSelect = (kind: AnimalAvatarKind) => {
    setAnimalAvatarPreference(user, kind);
    setAvatarFile(null);
    setAvatarPreview(null);
    if (user) {
      setUser({ ...user });
    }
    toast.success('Avatar style selected.');
  };

  return (
    // Three columns on wide screens so the whole profile fits on one screen.
    <div className="grid items-start gap-4 xl:grid-cols-3">
      {/* Profile info */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Account Information</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="flex items-center gap-4 mb-6">
            <div className="relative flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full bg-primary text-lg font-bold text-primary-foreground">
              {avatarPreview || user?.avatarUrl ? (
                <img
                  src={avatarPreview ?? uploadAssetUrl(user?.avatarUrl) ?? ''}
                  alt="avatar"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className={`flex h-full w-full items-center justify-center bg-linear-to-br ${avatar.bgClass}`}>
                  <span aria-label={`${avatar.kind} avatar`} role="img" className="text-2xl">
                    {avatar.emoji}
                  </span>
                </div>
              )}
            </div>
            <div>
              <div className="font-semibold">{user?.name}</div>
              <div className="text-sm text-muted-foreground">{user?.email}</div>
              <label className="mt-1 inline-flex min-h-6 cursor-pointer items-center gap-1.5 rounded py-1 text-xs text-primary hover:underline focus-within:ring-2 focus-within:ring-ring">
                <input
                  type="file"
                  accept="image/*"
                  className="sr-only"
                  onChange={(e) =>
                    setAvatarFile(e.target.files?.[0] ?? null)
                  }
                />
                Change avatar
              </label>
                <button
                type="button"
                  className="ml-3 mt-1 inline-flex min-h-6 items-center gap-1.5 py-1 text-xs text-primary hover:underline"
                onClick={() => setShowAnimalPicker((v) => !v)}
              >
                {showAnimalPicker ? 'Hide styles' : 'Choose avatar style'}
              </button>
              {avatarFile && (
                <span className="ml-2 text-xs text-muted-foreground">
                  {avatarFile.name} · save your profile to upload it
                </span>
              )}
              {showAnimalPicker && (
                <div className="mt-3 grid grid-cols-3 gap-2">
                  {ANIMAL_AVATARS.map((kind) => {
                    const a = animalAvatarByKind(kind);
                    const active = selectedAnimal === kind;
                    return (
                      <button
                        key={kind}
                        type="button"
                        onClick={() => handleAnimalSelect(kind)}
                        className={`flex items-center gap-2 rounded-lg border px-2 py-2 text-left transition ${
                          active
                            ? 'border-primary bg-accent'
                            : 'border-border bg-card hover:bg-muted'
                        }`}
                        title={`Use ${kind} avatar`}
                      >
                        <span className={`flex h-8 w-8 items-center justify-center rounded-full bg-muted bg-linear-to-br ${a.bgClass}`}>
                          <span role="img" aria-label={`${kind} avatar`}>
                            {a.emoji}
                          </span>
                        </span>
                        <span className="text-xs capitalize text-foreground">{kind}</span>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </div>

          <form
            onSubmit={profileForm.handleSubmit((v) => saveProfile.mutate(v))}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="profile-name">Full Name</Label>
              <Input
                id="profile-name"
                {...profileForm.register('name')}
              />
              {profileForm.formState.errors.name && (
                <p className="text-sm text-destructive">
                  {profileForm.formState.errors.name.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-email">Email</Label>
              <div className="flex gap-2">
                <Input id="profile-email" value={user?.email ?? ''} readOnly className={READ_ONLY_FIELD} />
                <Button type="button" variant="outline" onClick={() => setChangeEmailOpen(true)}>
                  Change
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-role">Role</Label>
              <Input
                id="profile-role"
                value={worksOnlyForHr(user) ? 'HR' : roleDisplayLabel(user?.role)}
                readOnly
                className={`${READ_ONLY_FIELD} capitalize`}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="profile-shop">Shop</Label>
              <Input
                id="profile-shop"
                value={user?.shop?.shopName ?? 'No shop linked'}
                readOnly
                className={READ_ONLY_FIELD}
              />
            </div>
            <Button
              type="submit"
              disabled={saveProfile.isPending}
              className="w-full"
            >
              {saveProfile.isPending ? 'Saving...' : 'Save Changes'}
            </Button>
          </form>
          {/* Outside the profile form: React events bubble through the dialog's portal. */}
          <ChangeEmailDialog open={changeEmailOpen} onOpenChange={setChangeEmailOpen} currentEmail={user?.email ?? ''} />
        </CardContent>
      </Card>

      {!worksOnlyForHr(user) && <EmailPreferencesCard />}

      {/* Change password */}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Change Password</CardTitle>
        </CardHeader>
        <CardContent>
          <form
            onSubmit={passwordForm.handleSubmit((v) =>
              changePassword.mutate(v),
            )}
            className="space-y-4"
          >
            <div className="space-y-2">
              <Label htmlFor="pw-current">Current Password</Label>
              <div className="relative">
                <Input
                  id="pw-current"
                  type={showCurrentPw ? 'text' : 'password'}
                  {...passwordForm.register('currentPassword')}
                />
                <button
                  type="button"
                  className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                  aria-label={showCurrentPw ? 'Hide current password' : 'Show current password'}
                  onClick={() => setShowCurrentPw((v) => !v)}
                >
                  {showCurrentPw ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {passwordForm.formState.errors.currentPassword && (
                <p className="text-sm text-destructive">
                  {passwordForm.formState.errors.currentPassword.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="pw-new">New Password</Label>
              <div className="relative">
                <Input
                  id="pw-new"
                  type={showNewPw ? 'text' : 'password'}
                  {...passwordForm.register('newPassword')}
                />
                <button
                  type="button"
                  className="absolute right-1 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded text-muted-foreground hover:text-foreground"
                  aria-label={showNewPw ? 'Hide new password' : 'Show new password'}
                  onClick={() => setShowNewPw((v) => !v)}
                >
                  {showNewPw ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
              {passwordForm.formState.errors.newPassword && (
                <p className="text-sm text-destructive">
                  {passwordForm.formState.errors.newPassword.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="pw-confirm">Confirm New Password</Label>
              <Input
                id="pw-confirm"
                type="password"
                {...passwordForm.register('confirmPassword')}
              />
              {passwordForm.formState.errors.confirmPassword && (
                <p className="text-sm text-destructive">
                  {passwordForm.formState.errors.confirmPassword.message}
                </p>
              )}
            </div>
            <Button
              type="submit"
              disabled={changePassword.isPending}
              className="w-full sm:w-auto"
            >
              {changePassword.isPending ? 'Changing...' : 'Change Password'}
            </Button>
          </form>
        </CardContent>
      </Card>

      <div className="space-y-4">
        <SettingsMfaCard />
        <SettingsGoogleCard />
      </div>
    </div>
  );
}

// --- Shop Details Tab ---

function ShopDetailsTab() {
  const user = useAuthStore((s) => s.user);
  const setUser = useAuthStore((s) => s.setUser);
  const isAdmin = isOrgAdminUser(user);
  const { data: shops, isLoading } = useShops();
  const updateShop = useUpdateShop();

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState({
    shopName: '',
    shopNumber: '',
    address: '',
  });

  const startEdit = (shop: Shop) => {
    setEditingId(shop.id);
    setEditForm({
      shopName: shop.shopName,
      shopNumber: shop.shopNumber,
      address: shop.address,
    });
  };

  const saveShop = async () => {
    if (!editingId) return;
    try {
      const updatedShop = await updateShop.mutateAsync({
        id: editingId,
        shopName: editForm.shopName.trim(),
        shopNumber: editForm.shopNumber.trim(),
        address: editForm.address.trim(),
      });
      if (user && user.shopId === updatedShop.id) {
        setUser({
          ...user,
          shop: updatedShop,
        });
      }
      setEditingId(null);
      toast.success('Shop updated successfully.');
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } })
          .response?.data?.error?.message ?? 'Failed to update shop.';
      toast.error(msg);
    }
  };

  if (isLoading) {
    return (
      <div className="space-y-4">
        {Array.from({ length: 2 }).map((_, i) => (
          <Card key={i}>
            <CardContent className="p-6">
              <Skeleton className="h-5 w-40 mb-4" />
              <Skeleton className="h-4 w-full mb-2" />
              <Skeleton className="h-4 w-3/4" />
            </CardContent>
          </Card>
        ))}
      </div>
    );
  }

  const displayShops = isAdmin
    ? shops ?? []
    : (shops ?? []).filter((s) => s.id === user?.shopId);

  if (displayShops.length === 0) {
    return (
      <div className="text-center py-12 text-muted-foreground">
        <Store className="h-10 w-10 mx-auto mb-3 opacity-50" />
        <p>No shop is linked to your account.</p>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-2xl">
      {displayShops.map((shop) => (
        <Card key={shop.id}>
          <CardHeader className="flex flex-row items-center justify-between pb-3">
            <CardTitle className="text-base flex items-center gap-2">
              <Store className="h-4 w-4 text-muted-foreground" />
              {shop.shopName}
            </CardTitle>
            {editingId !== shop.id && (
              <Button
                variant="ghost"
                size="sm"
                onClick={() => startEdit(shop)}
              >
                <Pencil className="h-4 w-4 mr-1" />
                Edit
              </Button>
            )}
          </CardHeader>
          <CardContent>
            {editingId === shop.id ? (
              <div className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="shopdetails-shop-name">Shop Name</Label>
                  <Input id="shopdetails-shop-name"
                    value={editForm.shopName}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, shopName: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="shopdetails-shop-code">Shop Code</Label>
                  <Input id="shopdetails-shop-code"
                    value={editForm.shopNumber}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, shopNumber: e.target.value }))
                    }
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="shopdetails-address">Address</Label>
                  <Input id="shopdetails-address"
                    value={editForm.address}
                    onChange={(e) =>
                      setEditForm((f) => ({ ...f, address: e.target.value }))
                    }
                  />
                </div>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    onClick={saveShop}
                    disabled={updateShop.isPending}
                  >
                    {updateShop.isPending ? 'Saving...' : 'Save'}
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => setEditingId(null)}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-2 text-sm">
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Code</span>
                  <span className="font-medium">{shop.shopNumber}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Address</span>
                  <span className="font-medium">{shop.address || '—'}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-muted-foreground">Status</span>
                  <StatusBadge status={shop.isActive ? 'Active' : 'Inactive'} />
                </div>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

// --- Users Tab (Admin) ---

/** Everybody has a home shop, also where the role works everywhere. */
function HomeShopHint({ role }: { role: string }) {
  if (!role || isShopScopedRole(role)) return null;
  return <p className="text-xs text-muted-foreground">This role works in all shops. The home shop is where they start.</p>;
}

function UsersTab() {
  const actor = useAuthStore((s) => s.user);
  const assignableRoleNames = assignableRolesForActor(actor?.role, useIsGuestHouse());
  const inviteableRoles = SYSTEM_ROLES.filter((r) => assignableRoleNames.includes(r.name));
  const { data: users, isLoading: usersLoading } = useUsers();
  const { data: shops, isLoading: shopsLoading } = useShops();
  const createUser = useCreateUser();
  const inviteUser = useInviteUser();
  const updateUser = useUpdateUser();
  const switchOffUser = useSwitchOffUser();
  const deleteUser = useDeleteUser();

  const [dialogOpen, setDialogOpen] = useState(false);
  const [inviteDialogOpen, setInviteDialogOpen] = useState(false);
  const [editingUser, setEditingUser] = useState<User | null>(null);
  // Their own role stays on the list when somebody else has to give it, so the field is never empty.
  const editableRoles = SYSTEM_ROLES.filter((r) => assignableRoleNames.includes(r.name) || r.name === editingUser?.role?.name);
  const [deleteConfirm, setDeleteConfirm] = useState<User | null>(null);
  const activeShops = (shops ?? []).filter((s) => s.isActive);
  // Their own home shop stays on the list after it was closed, so the field is never empty.
  const editableShops = (shops ?? []).filter((s) => s.isActive || s.id === editingUser?.shopId);
  /** The shop a new person most likely works in. With nothing to go by it is asked. */
  const likelyShopId = () => (activeShops.find((s) => s.id === actor?.shopId) ?? (activeShops.length === 1 ? activeShops[0] : undefined))?.id ?? '';

  const form = useForm<UserFormValues>({
    resolver: formResolver(userFormSchema),
    defaultValues: {
      name: '',
      email: '',
      password: '',
      roleId: '',
      shopId: '',
      isActive: true,
    },
  });
  const inviteForm = useForm<InviteFormValues>({
    resolver: formResolver(inviteFormSchema),
    defaultValues: {
      email: '',
      name: '',
      roleId: '',
      shopId: '',
    },
  });

  const initialsForUser = (name?: string | null) => {
    if (!name) return 'NA';
    const parts = name.trim().split(/\s+/);
    const first = parts[0]?.[0] ?? 'N';
    const second = parts[1]?.[0] ?? parts[0]?.[1] ?? 'A';
    return `${first}${second}`.toUpperCase();
  };

  const openCreate = () => {
    setEditingUser(null);
    form.reset({
      name: '',
      email: '',
      password: '',
      roleId: '',
      shopId: likelyShopId(),
      isActive: true,
    });
    setDialogOpen(true);
  };

  const openInvite = () => {
    inviteForm.reset({
      email: '',
      name: '',
      roleId: '',
      shopId: likelyShopId(),
    });
    setInviteDialogOpen(true);
  };

  const openEdit = (u: User) => {
    setEditingUser(u);
    form.reset({
      name: u.name,
      email: u.email,
      password: '',
      roleId: u.role?.name ?? '',
      shopId: u.shopId ?? '',
      isActive: u.isActive,
    });
    setDialogOpen(true);
  };

  /** Nothing but "Active" was taken away. That also goes through after the plan has ended, when no other change does. */
  const onlySwitchesOff = (user: User, values: UserFormValues) =>
    user.isActive && !values.isActive && !values.password && values.name === user.name && values.roleId === user.role?.name && values.shopId === (user.shopId ?? '');

  const onSubmit = async (values: UserFormValues) => {
    // A new user needs a password that meets the rule; an edit keeps the old one when left blank.
    const problem = !editingUser || values.password ? passwordProblem(values.password ?? '') : null;
    if (problem) {
      toast.error(problem);
      return;
    }
    try {
      const resolvedShopId = values.shopId;
      if (editingUser && onlySwitchesOff(editingUser, values)) {
        await switchOffUser.mutateAsync(editingUser.id);
        toast.success('User updated.');
      } else if (editingUser) {
        const payload = mapUserFormToUpdatePayload({
          id: editingUser.id,
          values,
          resolvedShopId,
        });
        await updateUser.mutateAsync(payload);
        toast.success('User updated.');
      } else {
        const payload = mapUserFormToCreatePayload({
          values,
          resolvedShopId,
        });
        await createUser.mutateAsync(payload);
        toast.success('User created.');
      }
      setDialogOpen(false);
    } catch (err: unknown) {
      const msg =
        (err as { response?: { data?: { error?: { message?: string } } } }).response?.data?.error?.message ??
        (editingUser ? 'Failed to update user.' : 'Failed to create user.');
      toast.error(msg);
    }
  };

  /** For somebody who works for HR the server points to this list, but whoever works only for HR is not in it. */
  const inviteProblem = (err: unknown, email: string) => {
    const isListed = users?.some((u) => u.email.toLowerCase() === email.trim().toLowerCase());
    return getApiErrorCode(err) === 'ALREADY_MEMBER' && isListed === false
      ? 'This person works only for HR. The Owner takes the HR role away under HR, Roles. Then invite them here.'
      : getApiErrorMessage(err, 'Failed to send invitation.');
  };

  const onInviteSubmit = async (values: InviteFormValues) => {
    try {
      const payload: InviteUserPayload = {
        email: values.email,
        name: values.name?.trim() || undefined,
        roleId: values.roleId,
        shopId: values.shopId,
      };
      await inviteUser.mutateAsync(payload);
      toast.success('Invitation sent.');
      setInviteDialogOpen(false);
    } catch (err) {
      toast.error(inviteProblem(err, values.email));
    }
  };

  const handleDelete = async () => {
    if (!deleteConfirm) return;
    try {
      await deleteUser.mutateAsync(deleteConfirm.id);
      toast.success('User deleted.');
      setDeleteConfirm(null);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Failed to delete user.'));
    }
  };

  if (usersLoading || shopsLoading) {
    return <TableSkeleton />;
  }

  return (
    <>
      <div className="flex justify-end mb-4 gap-2">
        <Button size="sm" variant="outline" onClick={openInvite}>
          <Send className="h-4 w-4 mr-1.5" />
          Invite User
        </Button>
        <Button size="sm" onClick={openCreate}>
          <Plus className="h-4 w-4 mr-1.5" />
          Add User
        </Button>
      </div>

      <Table>
        <TableHeader>
          <TableRow>
            <TableHead>Name</TableHead>
            <TableHead>Email</TableHead>
            <TableHead>Role</TableHead>
            <TableHead>Shop</TableHead>
            <TableHead>Status</TableHead>
            <TableHead className="text-right">Actions</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {(users ?? []).length === 0 ? (
            <TableRow>
              <TableCell colSpan={6} className="text-center py-8 text-muted-foreground">
                No users found.
              </TableCell>
            </TableRow>
          ) : (
            (users ?? []).map((u) => (
              <TableRow key={u.id}>
                <TableCell className="font-medium">
                  <div className="flex items-center gap-3">
                    {u.avatarUrl ? (
                      <img loading="lazy" decoding="async"
                        src={uploadAssetUrl(u.avatarUrl) ?? undefined}
                        alt={`${u.name} avatar`}
                        className="h-8 w-8 rounded-full object-cover"
                      />
                    ) : (
                      <div className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-semibold text-muted-foreground">
                        {initialsForUser(u.name)}
                      </div>
                    )}
                    <span>{u.name}</span>
                  </div>
                </TableCell>
                <TableCell>{u.email}</TableCell>
                <TableCell>
                  <Badge variant="secondary" className="capitalize">
                    {roleDisplayLabel(u.role?.name)}
                  </Badge>
                </TableCell>
                <TableCell>{u.shop?.shopName ?? '—'}</TableCell>
                <TableCell>
                  <StatusBadge status={u.isActive ? 'Active' : 'Inactive'} />
                </TableCell>
                <TableCell className="text-right">
                  <div className="flex justify-end gap-1">
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8"
                      aria-label={`Edit ${u.name}`}
                      onClick={() => openEdit(u)}
                    >
                      <Pencil className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                    <Button
                      variant="ghost"
                      size="icon"
                      className="h-8 w-8 text-destructive hover:text-destructive"
                      aria-label={`Delete ${u.name}`}
                      onClick={() => setDeleteConfirm(u)}
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))
          )}
        </TableBody>
      </Table>

      <UserInvitationsCard />

      {/* Invite Dialog */}
      <Dialog open={inviteDialogOpen} onOpenChange={setInviteDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Invite User</DialogTitle>
            <DialogDescription>Send an invite link so the user sets their own password.</DialogDescription>
          </DialogHeader>
          <form onSubmit={inviteForm.handleSubmit(onInviteSubmit)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="users-email">Email</Label>
              <Input id="users-email" type="email" {...inviteForm.register('email')} />
              {inviteForm.formState.errors.email && (
                <p className="text-sm text-destructive">
                  {inviteForm.formState.errors.email.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="users-display-name-optional">Display name (optional)</Label>
              <Input id="users-display-name-optional" {...inviteForm.register('name')} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-role">Role</Label>
              <Select
                value={inviteForm.watch('roleId')}
                onValueChange={(v) => inviteForm.setValue('roleId', v)}
              >
                <SelectTrigger id="invite-role">
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  {inviteableRoles.map((r) => (
                    <SelectItem key={r.name} value={r.name}>
                      {r.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {inviteForm.formState.errors.roleId && (
                <p className="text-sm text-destructive">
                  {inviteForm.formState.errors.roleId.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="invite-shop">Home shop</Label>
              <Select
                value={inviteForm.watch('shopId')}
                onValueChange={(v) => inviteForm.setValue('shopId', v)}
              >
                <SelectTrigger id="invite-shop">
                  <SelectValue placeholder="Select shop" />
                </SelectTrigger>
                <SelectContent>
                  {activeShops.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.shopName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <HomeShopHint role={inviteForm.watch('roleId')} />
              {inviteForm.formState.errors.shopId && (
                <p className="text-sm text-destructive">
                  {inviteForm.formState.errors.shopId.message}
                </p>
              )}
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setInviteDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={inviteUser.isPending}>
                {inviteUser.isPending ? 'Sending...' : 'Send invite'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Create / Edit Dialog */}
      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>
              {editingUser ? 'Edit User' : 'Add New User'}
            </DialogTitle>
            <DialogDescription>
              {editingUser
                ? 'Update the user details below.'
                : 'Fill in the details to create a new user.'}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="users-name">Name</Label>
              <Input id="users-name" {...form.register('name')} />
              {form.formState.errors.name && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.name.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="users-email-2">Email</Label>
              <Input id="users-email-2"
                type="email"
                {...form.register('email')}
                readOnly={!!editingUser}
                className={editingUser ? 'bg-muted' : ''}
              />
              {form.formState.errors.email && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.email.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-password">
                Password{editingUser ? ' (leave blank to keep current)' : ''}
              </Label>
              <Input id="user-password" type="password" autoComplete="new-password" {...form.register('password')} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-role">Role</Label>
              <Select
                value={form.watch('roleId')}
                onValueChange={(v) => form.setValue('roleId', v)}
              >
                <SelectTrigger id="user-role">
                  <SelectValue placeholder="Select role" />
                </SelectTrigger>
                <SelectContent>
                  {editableRoles.map((r) => (
                    <SelectItem key={r.name} value={r.name}>
                      {r.title}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {form.formState.errors.roleId && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.roleId.message}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="user-shop">Home shop</Label>
              <Select
                value={form.watch('shopId')}
                onValueChange={(v) => form.setValue('shopId', v)}
              >
                <SelectTrigger id="user-shop">
                  <SelectValue placeholder="Select shop" />
                </SelectTrigger>
                <SelectContent>
                  {editableShops.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.shopName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <HomeShopHint role={form.watch('roleId')} />
              {form.formState.errors.shopId && (
                <p className="text-sm text-destructive">
                  {form.formState.errors.shopId.message}
                </p>
              )}
            </div>
            <div className="flex items-center gap-3">
              <Switch
                id="user-active"
                checked={form.watch('isActive')}
                onCheckedChange={(v) => form.setValue('isActive', v)}
              />
              <Label htmlFor="user-active">Active</Label>
            </div>
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => setDialogOpen(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                disabled={createUser.isPending || updateUser.isPending || switchOffUser.isPending}
              >
                {createUser.isPending || updateUser.isPending || switchOffUser.isPending
                  ? 'Saving...'
                  : editingUser
                    ? 'Update User'
                    : 'Create User'}
              </Button>
            </DialogFooter>
          </form>
          {/* B6.1b: the other shops a shop-scoped person may work in. */}
          {editingUser ? <UserShopAccessCard userId={editingUser.id} /> : null}
        </DialogContent>
      </Dialog>

      {/* Delete confirmation */}
      <Dialog
        open={!!deleteConfirm}
        onOpenChange={() => setDeleteConfirm(null)}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete User</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{' '}
              <strong>{deleteConfirm?.name}</strong>? This action cannot be
              undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setDeleteConfirm(null)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleDelete}
              disabled={deleteUser.isPending}
            >
              {deleteUser.isPending ? 'Deleting...' : 'Delete'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

// --- Branding Tab ---

function BrandingTab() {
  const user = useAuthStore((s) => s.user);
  const { data: companies = [] } = useCompanies();
  const company = companies.find((c) => c.id === user?.companyId) ?? companies[0];

  // Query company branding
  const companyBranding = useQuery({
    queryKey: ['branding', 'company', company?.id],
    queryFn: async () => {
      if (!company?.id) return null;
      try {
        const res = await api.get(`/companies/${company.id}/branding`);
        return apiData(res);
      } catch (err) {
        // No branding saved yet is a normal starting point; anything else is a real failure
        // and must not show an empty form that Save would write back over the real branding.
        if ((err as { response?: { status?: number } })?.response?.status === 404) return null;
        throw err;
      }
    },
    enabled: !!company?.id,
  });

  // Query shop branding
  const [companyForm, setCompanyForm] = useState({
    companyName: companyBranding.data?.profile?.companyName || '',
    gstNumber: companyBranding.data?.profile?.gstNumber || companyBranding.data?.profile?.taxId || '',
    address: companyBranding.data?.profile?.address || '',
    phone: companyBranding.data?.profile?.phone || '',
    email: companyBranding.data?.profile?.email || '',
    website: companyBranding.data?.profile?.website || '',
    footerText: companyBranding.data?.profile?.footerText || '',
    primaryColor: companyBranding.data?.profile?.primaryColor || '#000000',
    secondaryColor: companyBranding.data?.profile?.secondaryColor || '#FFFFFF',
    accentColor: companyBranding.data?.profile?.accentColor || '#0066CC',
  });

  const [companyLogoFile, setCompanyLogoFile] = useState<File | null>(null);
  const [companyLogoPreview, setCompanyLogoPreview] = useState<string | null>(null);

  // Update form when data loads
  useEffect(() => {
    if (companyBranding.data?.profile) {
      setCompanyForm({
        companyName: companyBranding.data.profile.companyName || '',
        gstNumber: companyBranding.data.profile.gstNumber || companyBranding.data.profile.taxId || '',
        address: companyBranding.data.profile.address || '',
        phone: companyBranding.data.profile.phone || '',
        email: companyBranding.data.profile.email || '',
        website: companyBranding.data.profile.website || '',
        footerText: companyBranding.data.profile.footerText || '',
        primaryColor: companyBranding.data.profile.primaryColor || '#000000',
        secondaryColor: companyBranding.data.profile.secondaryColor || '#FFFFFF',
        accentColor: companyBranding.data.profile.accentColor || '#0066CC',
      });
    }
  }, [companyBranding.data]);

  const savedLogo = uploadAssetUrl(companyBranding.data?.profile?.logoUrl);
  const logoSrc = companyLogoPreview ?? savedLogo;
  const [logoBroken, setLogoBroken] = useState(false);
  useEffect(() => setLogoBroken(false), [logoSrc]);

  // Logo preview
  useEffect(() => {
    if (!companyLogoFile) {
      setCompanyLogoPreview(null);
      return;
    }
    const url = URL.createObjectURL(companyLogoFile);
    setCompanyLogoPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [companyLogoFile]);

  // Update company branding mutation
  const updateCompanyBranding = useMutation({
    mutationFn: async () => {
      if (!company) throw new Error('Company not found');
      const formData = new FormData();
      Object.entries(companyForm).forEach(([key, value]) => {
        formData.append(key, String(value));
      });
      if (companyLogoFile) {
        formData.append('logo', companyLogoFile);
      }
      try {
        await api.patch(`/companies/${company.id}/branding`, formData, {
          headers: { 'Content-Type': 'multipart/form-data' },
        });
      } catch (err: unknown) {
        const errorMsg = getApiErrorMessage(err, 'Failed to update branding');
        console.error('Branding update error:', err);
        throw new Error(errorMsg, { cause: err });
      }
    },
    onSuccess: () => {
      toast.success('Company branding updated successfully.');
      setCompanyLogoFile(null);
      companyBranding.refetch();
    },
    onError: (err: unknown) => {
      const msg = err instanceof Error ? err.message : 'Failed to update company branding';
      toast.error(msg);
    },
  });

  // Branding health status
  const healthStatus = companyBranding.data?.health;
  const isHealthy = healthStatus?.score === 100;

  if (companyBranding.isError) {
    return (
      <FormErrorBanner
        message={getApiErrorMessage(companyBranding.error, 'Could not load your branding.')}
        onRetry={() => void companyBranding.refetch()}
      />
    );
  }
  if (!company || companyBranding.isLoading) {
    return (
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]" role="status" aria-label="Loading branding">
        <Skeleton className="h-[32rem] w-full rounded-xl" />
        <Skeleton className="h-48 w-full rounded-xl" />
      </div>
    );
  }

  return (
    // Company branding on the left; the health check and shop branding beside it, so it fits on one screen.
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
      <Card>
        <CardHeader>
          <CardTitle>Company Branding</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {/* Logo Upload */}
          <div className="space-y-2">
            <Label htmlFor="company-logo" className="text-base font-semibold">Logo</Label>
            <div className="flex items-end gap-4">
              <div className="flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg border-2 border-border bg-muted">
                {logoSrc && !logoBroken ? (
                  <img loading="lazy" decoding="async"
                    key={logoSrc}
                    src={logoSrc}
                    alt="Company logo"
                    className="h-16 w-16 object-contain"
                    onError={() => setLogoBroken(true)}
                  />
                ) : (
                  <span className="px-1 text-center text-xs text-muted-foreground">{logoBroken ? 'Logo could not be loaded' : 'No logo'}</span>
                )}
              </div>
              <div className="flex-1 space-y-2">
                <Input
                  id="company-logo"
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  onChange={(e) => {
                    const file = e.target.files?.[0] ?? null;
                    if (file && file.size > LOGO_MAX_BYTES) {
                      toast.error('That logo is larger than 5 MB. Choose a smaller image.');
                      e.target.value = '';
                      setCompanyLogoFile(null);
                      return;
                    }
                    setCompanyLogoFile(file);
                  }}
                />
                <p className="text-xs text-muted-foreground">
                  PNG, JPG or WebP, up to 5 MB. {companyLogoFile ? 'Press Save to use it.' : ''}
                </p>
              </div>
            </div>
          </div>

          <Separator />

          {/* Company Info */}
          <div className="grid gap-4 md:grid-cols-2 2xl:grid-cols-3">
            <div className="space-y-2">
              <Label htmlFor="companyName">Company Name</Label>
              <Input
                id="companyName"
                value={companyForm.companyName}
                onChange={(e) => setCompanyForm((p) => ({ ...p, companyName: e.target.value }))}
                placeholder="Your company name"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gstNumber">GST Number</Label>
              <Input
                id="gstNumber"
                value={companyForm.gstNumber}
                onChange={(e) => setCompanyForm((p) => ({ ...p, gstNumber: e.target.value }))}
                placeholder="GST ID"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="phone">Phone</Label>
              <Input
                id="phone"
                type="tel"
                value={companyForm.phone}
                onChange={(e) => setCompanyForm((p) => ({ ...p, phone: e.target.value }))}
                placeholder="+1 (555) 123-4567"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="email">Email</Label>
              <Input
                id="email"
                type="email"
                value={companyForm.email}
                onChange={(e) => setCompanyForm((p) => ({ ...p, email: e.target.value }))}
                placeholder="info@company.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="website">Website</Label>
              <Input
                id="website"
                type="url"
                value={companyForm.website}
                onChange={(e) => setCompanyForm((p) => ({ ...p, website: e.target.value }))}
                placeholder="https://company.com"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="address">Address</Label>
              <Input
                id="address"
                value={companyForm.address}
                onChange={(e) => setCompanyForm((p) => ({ ...p, address: e.target.value }))}
                placeholder="Street address"
              />
            </div>
          </div>

          {/* Footer Text */}
          <div className="space-y-2">
            <Label htmlFor="footerText">Footer Text (appears on PDFs)</Label>
            <Input
              id="footerText"
              value={companyForm.footerText}
              onChange={(e) => setCompanyForm((p) => ({ ...p, footerText: e.target.value }))}
              placeholder="Thank you for your business"
            />
          </div>

          <Separator />

          {/* Theme Colors */}
          <div className="space-y-2">
            <Label className="text-base font-semibold">Theme Colors</Label>
            <div className="grid gap-4 md:grid-cols-3">
              <div className="space-y-2">
                <Label htmlFor="primaryColor">Primary Color</Label>
                <div className="flex gap-2">
                  <Input
                    id="primaryColor"
                    type="color"
                    value={companyForm.primaryColor}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, primaryColor: e.target.value }))}
                    className="h-10 w-20"
                  />
                  <Input
                    type="text"
                    aria-label="Primary color hex value"
                    value={companyForm.primaryColor}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, primaryColor: e.target.value }))}
                    className="flex-1"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="secondaryColor">Secondary Color</Label>
                <div className="flex gap-2">
                  <Input
                    id="secondaryColor"
                    type="color"
                    value={companyForm.secondaryColor}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, secondaryColor: e.target.value }))}
                    className="h-10 w-20"
                  />
                  <Input
                    type="text"
                    aria-label="Secondary color hex value"
                    value={companyForm.secondaryColor}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, secondaryColor: e.target.value }))}
                    className="flex-1"
                  />
                </div>
              </div>
              <div className="space-y-2">
                <Label htmlFor="accentColor">Accent Color</Label>
                <div className="flex gap-2">
                  <Input
                    id="accentColor"
                    type="color"
                    value={companyForm.accentColor}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, accentColor: e.target.value }))}
                    className="h-10 w-20"
                  />
                  <Input
                    type="text"
                    aria-label="Accent color hex value"
                    value={companyForm.accentColor}
                    onChange={(e) => setCompanyForm((p) => ({ ...p, accentColor: e.target.value }))}
                    className="flex-1"
                  />
                </div>
              </div>
            </div>
          </div>

          <Separator />

          {/* Save Button */}
          <div className="flex justify-end">
            <Button
              onClick={() => updateCompanyBranding.mutate()}
              loading={updateCompanyBranding.isPending}
              loadingLabel="Saving…"
              className="w-full sm:w-auto"
            >
              Save company branding
            </Button>
          </div>
        </CardContent>
      </Card>

      <div className="space-y-4">
          <Card className={isHealthy ? 'border-green-200 dark:border-green-500/30 bg-green-50/50 dark:bg-green-500/10' : 'border-amber-200 dark:border-amber-500/30 bg-amber-50/50 dark:bg-amber-500/10'}>
            <CardHeader>
              <CardTitle className="flex items-center justify-between">
                <span>Branding Status</span>
                <span className={`text-sm font-semibold ${isHealthy ? 'text-green-700 dark:text-green-300' : 'text-amber-700 dark:text-amber-300'}`}>
                  {isHealthy ? 'Complete' : `${healthStatus?.score || 0}%`}
                </span>
              </CardTitle>
            </CardHeader>
            <CardContent>
              {healthStatus?.missing && healthStatus.missing.length > 0 && (
                <div className="space-y-2">
                  {healthStatus.missing.map((item: string) => (
                    <div key={item} className="flex items-center text-sm text-amber-700 dark:text-amber-300">
                      <AlertTriangle className="mr-2 h-4 w-4" />
                      <span>Missing: {item}</span>
                    </div>
                  ))}
                </div>
              )}
              {isHealthy && <p className="text-sm text-green-700 dark:text-green-300">All branding fields are complete</p>}
            </CardContent>
          </Card>

          {/* Shop Branding Section */}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Shop branding</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="text-sm text-muted-foreground">
                Every shop uses the company branding above. Changes you save there apply to all shops' bills and documents.
              </p>
            </CardContent>
          </Card>
      </div>
    </div>
  );
}

function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}


function CategoriesTab() {
  const { categories, isLoading, isError, refetch, addCategory, removeCategory, setCategoryStockAccount, isSaving } = useProductCategories();
  const { data: stockAccounts } = useStockAccounts();
  const [form, setForm] = useState({ name: '', code: '', skuPrefix: '', description: '', stockAccountId: '' });

  const onAdd = async () => {
    if (!form.name.trim() || !form.code.trim() || !form.skuPrefix.trim()) {
      toast.error('Name, code, and SKU prefix are required');
      return;
    }
    const exists = categories.some(
      (c) => c.name.toLowerCase() === form.name.trim().toLowerCase() || c.code.toLowerCase() === form.code.trim().toLowerCase(),
    );
    if (exists) {
      toast.error('Category name or code already exists');
      return;
    }
    try {
      await addCategory({
        name: form.name.trim(),
        code: form.code.trim().toUpperCase(),
        skuPrefix: form.skuPrefix.trim().toUpperCase(),
        description: form.description.trim() || undefined,
        stockAccountId: form.stockAccountId || null,
      });
      setForm({ name: '', code: '', skuPrefix: '', description: '', stockAccountId: '' });
      toast.success('Category added');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not add the category'));
    }
  };

  const { confirm, confirmDialog } = useConfirm();
  const onDelete = async (id: string | undefined, name: string) => {
    if (!id) return;
    const ok = await confirm({
      title: `Delete the category "${name}"?`,
      description: 'Products already in this category keep it; it just stops being offered for new products.',
      confirmLabel: 'Delete category',
      variant: 'destructive',
    });
    if (!ok) return;
    try {
      await removeCategory(id);
      toast.success('Category deleted');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not delete the category'));
    }
  };

  /** Points the category's stock at a chart account, or back to Stock In Hand; shows what the server stored. */
  const onStockAccount = async (id: string | undefined, stockAccountId: string) => {
    if (!id) return;
    try {
      await setCategoryStockAccount({ id, stockAccountId: stockAccountId || null });
      toast.success(stockAccountId ? 'Stock account set' : 'Stock account cleared — Stock In Hand takes this category');
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not set the stock account'));
    }
  };

  return (
    <div className="space-y-4">
      {confirmDialog}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Add product category</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3 max-md:grid-cols-2 md:grid-cols-4">
          <div className="space-y-1 max-md:col-span-2"><Label htmlFor="category-name">Category name</Label><Input id="category-name" value={form.name} onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))} /></div>
          <div className="space-y-1"><Label htmlFor="category-code">Code</Label><Input id="category-code" value={form.code} onChange={(e) => setForm((p) => ({ ...p, code: e.target.value }))} /></div>
          <div className="space-y-1"><Label htmlFor="category-sku-prefix">SKU prefix</Label><Input id="category-sku-prefix" value={form.skuPrefix} onChange={(e) => setForm((p) => ({ ...p, skuPrefix: e.target.value }))} /></div>
          <div className="space-y-1 max-md:col-span-2"><Label htmlFor="category-description">Description</Label><Input id="category-description" value={form.description} onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))} /></div>
          <div className="space-y-1 max-md:col-span-2 md:col-span-2">
            <Label htmlFor="category-stock-account">Stock account (accounting)</Label>
            <Select value={form.stockAccountId} onValueChange={(v) => setForm((p) => ({ ...p, stockAccountId: v }))}>
              <SelectTrigger id="category-stock-account"><SelectValue placeholder="Stock In Hand (default)" /></SelectTrigger>
              <SelectContent>
                {(stockAccounts ?? []).map((a) => (
                  <SelectItem key={a.id} value={a.id}>{a.code} — {a.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Which accounting account the stock of this category posts to. Leave it on Stock In Hand unless the books split stock by category.</p>
          </div>
          <div className="max-md:col-span-2 md:col-span-4">
            <Button size="sm" onClick={() => void onAdd()} disabled={isSaving}><Plus className="h-4 w-4 mr-1" />Add category</Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Product categories</CardTitle>
        </CardHeader>
        <CardContent>
          {isLoading ? (
            <TableSkeleton rows={4} />
          ) : isError ? (
            <div className="py-6 text-center text-sm text-muted-foreground">
              Could not load categories.{' '}
              <Button variant="link" size="sm" className="h-auto p-0" onClick={() => void refetch()}>Try again</Button>
            </div>
          ) : categories.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">No categories yet. Add one above.</p>
          ) : (
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Code</TableHead><TableHead>SKU Prefix</TableHead><TableHead>Description</TableHead><TableHead>Stock account</TableHead><TableHead className="text-right" data-mobile-cell="corner">Actions</TableHead></TableRow></TableHeader>
            <TableBody>
              {categories.map((c) => (
                <TableRow key={c.id ?? c.code}>
                  <TableCell>{c.name}</TableCell>
                  <TableCell>{c.code}</TableCell>
                  <TableCell>{c.skuPrefix}</TableCell>
                  <TableCell>{c.description ?? '-'}</TableCell>
                  <TableCell>
                    {(stockAccounts ?? []).length > 0 && c.id ? (
                      <Select value={c.stockAccountId ?? ''} onValueChange={(v) => void onStockAccount(c.id, v)}>
                        <SelectTrigger className="w-56" aria-label={`Stock account of ${c.name}`}><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectItem value=""><span className="text-muted-foreground">Stock In Hand (default)</span></SelectItem>
                          {(stockAccounts ?? []).map((a) => (
                            <SelectItem key={a.id} value={a.id}>{a.code} — {a.name}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <span className="text-muted-foreground"><span>Stock In Hand (default)</span></span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    <Button variant="ghost" size="icon" aria-label={`Delete category ${c.name}`} onClick={() => void onDelete(c.id, c.name)}>
                      <Trash2 className="h-4 w-4 text-destructive" aria-hidden="true" />
                    </Button>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

// --- Main component ---

export function SettingsPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = isOrgAdminUser(user);
  const hrAlone = worksOnlyForHr(user);
  const { data: subscription } = useSubscription();
  const backupEnabled = backupsAllowed(subscription);
  // The Integration Hub's routes need api:manage (#195).
  const canIntegrate = Boolean(user?.permissions?.includes('api:manage'));
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = useMemo(() => {
    const requested = searchParams.get('tab');
    const allowed = new Set(hrAlone ? ['profile', 'cookies'] : ['profile', 'shop', 'cookies', 'whatsapp']);
    if (isAdmin || user?.permissions?.includes('company:read')) allowed.add('organisation');
    if (isAdmin || user?.permissions?.includes('shop:read')) allowed.add('locations');
    if (isAdmin && backupEnabled) allowed.add('backups');
    if (canIntegrate) allowed.add('integrations');
    if (isAdmin) {
      allowed.add('users');
      allowed.add('categories');
      allowed.add('branding');
      allowed.add('roles');
      allowed.add('customization');
    }
    if (requested && allowed.has(requested)) return requested;
    return 'profile';
  }, [backupEnabled, canIntegrate, hrAlone, isAdmin, searchParams, user?.permissions]);

  const canOrganisation = isAdmin || Boolean(user?.permissions?.includes('company:read'));
  const canLocations = isAdmin || Boolean(user?.permissions?.includes('shop:read'));
  // The menu on the left, grouped like Zoho's settings. Groups with nothing the user may open are left out.
  const groups: Array<{ title: string; items: Array<{ value: string; label: string; icon: ElementType; show: boolean }> }> = [
    {
      title: 'Your account',
      items: [
        { value: 'profile', label: 'Profile', icon: UserIcon, show: true },
        { value: 'shop', label: 'My location', icon: Store, show: !hrAlone },
        { value: 'cookies', label: 'Cookie preferences', icon: Cookie, show: true },
      ],
    },
    {
      title: 'Organisation',
      items: [
        { value: 'organisation', label: 'Organisation', icon: Building2, show: canOrganisation },
        { value: 'locations', label: 'Locations', icon: MapPin, show: canLocations },
        { value: 'branding', label: 'Branding', icon: Paintbrush, show: isAdmin },
        { value: 'categories', label: 'Categories', icon: ClipboardList, show: isAdmin },
      ],
    },
    {
      title: 'Users & access',
      items: [
        { value: 'users', label: 'Users', icon: UsersIcon, show: isAdmin },
        { value: 'roles', label: 'Roles & permissions', icon: Shield, show: isAdmin },
      ],
    },
    {
      title: 'Workspace',
      items: [
        { value: 'customization', label: 'Customization', icon: SlidersHorizontal, show: isAdmin },
        { value: 'integrations', label: 'Integrations', icon: Link2, show: canIntegrate },
        { value: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, show: !hrAlone },
        { value: 'backups', label: 'Backups', icon: DatabaseBackup, show: isAdmin && backupEnabled },
      ],
    },
  ];
  const moreLinks = isAdmin
    ? [
        { to: '/settings/regional', label: 'Regional formats' },
        { to: '/settings/usage', label: 'Usage and quotas' },
        { to: '/settings/dashboard-builder', label: 'Dashboard builder' },
        { to: '/settings/document-templates', label: 'Document templates' },
      ]
    : [];

  return (
    <AppLayout active="Settings">
      <div className="settings-page space-y-3">
        <PageHeader
          title="Settings"
          description={hrAlone ? 'Your profile, password and sign-in security.' : 'Your profile, organisation, locations and workspace preferences.'}
          className="mb-0"
        />

        <Tabs
          value={activeTab}
          orientation="vertical"
          onValueChange={(tab) => {
            const next = new URLSearchParams(searchParams);
            next.set('tab', tab);
            if (tab === 'customization' && !next.get('section')) {
              next.set('section', 'transaction-number-series');
            }
            setSearchParams(next, { replace: true });
          }}
          className="grid grid-cols-[minmax(0,1fr)] items-start gap-5 lg:grid-cols-[230px_minmax(0,1fr)]"
        >
          <nav aria-label="Settings sections" className="min-w-0 rounded-xl border border-border bg-card p-2 max-md:rounded-none max-md:border-0 max-md:bg-transparent max-md:p-0 lg:sticky lg:top-20">
            <TabsList className="flex h-auto w-full flex-row flex-nowrap items-stretch gap-1 overflow-x-auto rounded-none bg-transparent p-0 max-md:gap-0 max-md:bg-transparent! max-md:border-b max-md:border-border lg:flex-col lg:overflow-visible" data-testid="settings-menu">
              {groups.map((group) => {
                const items = group.items.filter((item) => item.show);
                if (items.length === 0) return null;
                return (
                  <div key={group.title} role="presentation" className="contents lg:block lg:pb-1 lg:last:pb-0">
                    <p role="presentation" className="flex shrink-0 max-md:hidden items-center pl-2 pr-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground lg:block lg:px-3 lg:pb-0.5 lg:pt-1.5">{group.title}</p>
                    {items.map(({ value, label, icon: Icon }) => (
                      <TabsTrigger
                        key={value}
                        value={value}
                        className="w-auto shrink-0 justify-start gap-2 rounded-md px-3 py-1.5 lg:min-h-0 lg:w-full lg:py-1 max-md:rounded-none max-md:border-0! max-md:border-b-2! max-md:border-transparent max-md:data-[state=active]:bg-transparent! data-[state=active]:bg-accent data-[state=active]:text-primary"
                      >
                        <Icon className="h-4 w-4" />
                        {label}
                      </TabsTrigger>
                    ))}
                  </div>
                );
              })}
            </TabsList>
            {moreLinks.length > 0 && (
              <div className="mt-1 hidden border-t border-border pt-1 lg:block">
                <p className="px-3 pb-0.5 pt-1 text-[10.5px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">More settings</p>
                {moreLinks.map((link) => (
                  <Link key={link.to} to={link.to} className="flex min-h-7 items-center rounded-md px-3 text-sm text-muted-foreground hover:bg-accent hover:text-foreground">
                    {link.label}
                  </Link>
                ))}
              </div>
            )}
            {moreLinks.length > 0 && (
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 border-t border-border px-1 pt-2 text-sm max-md:mt-0 max-md:flex-nowrap max-md:overflow-x-auto max-md:border-0 max-md:pt-0 max-md:whitespace-nowrap max-md:[scrollbar-width:none] lg:hidden">
                {moreLinks.map((link) => (
                  <Link key={link.to} to={link.to} className="inline-flex min-h-6 items-center underline underline-offset-4">{link.label}</Link>
                ))}
              </div>
            )}
          </nav>

          <div className="settings-panel min-w-0">
          <TabsContent value="profile" className="mt-0">
            <SettingsSectionHeader title="Profile" description="Your name, photo, password and sign-in security." />
            <ProfileTab />
          </TabsContent>
          {canOrganisation && <TabsContent value="organisation" className="mt-0 space-y-4"><AccountingSettingsCard /><CompaniesListView /></TabsContent>}
          {canLocations && <TabsContent value="locations" className="mt-0"><PlantsListView /></TabsContent>}

          <TabsContent value="shop" className="mt-0">
            <SettingsSectionHeader title="My location" description="The shop or warehouse you work from, and its details." />
            <ShopDetailsTab />
          </TabsContent>

          <TabsContent value="cookies" className="mt-0">
            <SettingsSectionHeader title="Cookie preferences" description="Choose which optional cookies this browser may use." />
            <CookiePreferencesTab />
          </TabsContent>

          {isAdmin && backupEnabled && (
            <TabsContent value="backups" className="mt-0">
              <SettingsBackupTab />
            </TabsContent>
          )}

          <TabsContent value="whatsapp" className="mt-0">
            <SettingsSectionHeader title="WhatsApp" description="Send bills and documents to customers, and manage linked devices." />
            <SettingsWhatsAppTab />
          </TabsContent>

          {canIntegrate && (
            <TabsContent value="integrations" className="mt-0">
              <SettingsSectionHeader title="Integrations" description="Connect stores, accounting and other systems, and keep data in sync." />
              <Suspense
                fallback={
                  <div className="space-y-4" role="status" aria-label="Loading integrations">
                    <Skeleton className="h-40 w-full rounded-xl" />
                    <Skeleton className="h-40 w-full rounded-xl" />
                    <Skeleton className="h-40 w-full rounded-xl" />
                  </div>
                }
              >
                <SettingsIntegrationsTab />
              </Suspense>
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="users" className="mt-0">
              <SettingsSectionHeader title="Users" description="Invite people, set their role and the locations they can work in." />
              <UsersTab />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="categories" className="mt-0">
              <SettingsSectionHeader title="Categories" description="Product categories, their codes, SKU prefixes and the accounting account each one's stock posts to." />
              <CategoriesTab />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="branding" className="mt-0 space-y-4">
              <SettingsSectionHeader title="Branding" description="Your logo, company details and colours on bills and documents, and the paper they print on." />
              <InvoicePaperCard />
              <BrandingTab />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="roles" className="mt-0">
              <SettingsSectionHeader title="Roles & permissions" description="What each role can see and do." />
              <SettingsRolesTab />
            </TabsContent>
          )}

          {isAdmin && (
            <TabsContent value="customization" className="mt-0">
              <SettingsCustomizationTab />
            </TabsContent>
          )}
          </div>
        </Tabs>
      </div>
    </AppLayout>
  );
}
