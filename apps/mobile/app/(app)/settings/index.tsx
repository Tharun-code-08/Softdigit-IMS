import { humanizeCode } from '@/lib/format';
import { useState } from 'react';
import { Linking, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import Constants from 'expo-constants';
import { getWebOrigin } from '@/api/client';
import { PlanCard } from '@/components/PlanCard';
import { WorkingShopSheet } from '@/components/WorkingShopSheet';
import { usePageEnd } from '@/hooks/use-page-end';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useWaitingWork } from '@/hooks/use-waiting-work';
import { useAuthStore } from '@/store/authStore';
import { useLockStore } from '@/store/lockStore';
import { lockActive } from '@/lib/auth/app-lock-rules';
import { switchWorkspace } from '@/lib/session';
import { requestSignOut } from '@/components/SignOutSheet';
import { getApiErrorMessage } from '@/lib/api-error';
import { worksOnlyForHr } from '@/lib/hr/who';
import { hasPermission } from '@/lib/permissions';
import { Badge, Button, Card, IconCircle, ListRow, Muted, Screen, Subtitle } from '@/components/ui';
import { DetailField } from '@/components/DetailField';
import { colors, radius, spacing, typography } from '@/theme';
import { confirmAlert } from '@/components/ConfirmSheet';
import { shopLabel } from '@/lib/context-line';
import { showToast } from '@/components/Toast';
import { appVersion, currentVariant } from '@/lib/app-info';
import { showsTestLabel } from '@/lib/build-variant';
import { crashReportingOn } from '@/lib/crash-reporting';
import { reportError } from '@/lib/error-reporting';

export default function SettingsScreen() {
  const end = usePageEnd();
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const hasPeople = useServerCan('people');
  const lockOn = useLockStore((s) => lockActive(s.settings, s.canLock));
  const lockAfter = useLockStore((s) => s.settings.lockAfterMinutes);
  const canLock = useLockStore((s) => s.canLock);
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);
  const hrAlone = worksOnlyForHr(user);
  const workspaces = user?.workspaces ?? [];
  // What is not sent yet stays with its workspace: each one says how much waits there.
  const waiting = useWaitingWork()?.byCompany ?? {};

  function handleSwitch(companyId: string, companyName: string) {
    const here = user?.companyId ? (waiting[user.companyId] ?? 0) : 0;
    const left = here > 0 ? ` ${here} not sent yet: ${here === 1 ? 'it waits' : 'they wait'} until you come back here.` : '';
    confirmAlert('Switch workspace', `Open ${companyName}? You will see its products, stock and documents.${left}`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Switch',
        onPress: async () => {
          setSwitchingTo(companyId);
          try {
            await switchWorkspace(companyId);
            // Back to the start: pages opened before belong to the other workspace.
            if (router.canDismiss()) router.dismissAll();
            router.replace('/' as Href);
            showToast(`Now in ${companyName}`, 'info');
          } catch (err) {
            confirmAlert('Could not switch', getApiErrorMessage(err, 'Try again.'), [{ text: 'OK' }]);
          } finally {
            setSwitchingTo(null);
          }
        },
      },
    ]);
  }

  async function handleSignOut() {
    if (await requestSignOut()) router.replace('/(auth)/sign-in');
  }

  return (
    <Screen>
      <ScrollView contentContainerStyle={{ paddingBottom: end }}>
        {/* Who is signed in. */}
        <Card style={styles.profile}>
          <View style={styles.avatar}>
            <Text style={styles.avatarText} maxFontSizeMultiplier={typography.most.chip}>{(user?.name ?? '?').trim().charAt(0).toUpperCase()}</Text>
          </View>
          <View style={styles.profileText}>
            <Text style={styles.profileName} accessibilityRole="header">{user?.name ?? '—'}</Text>
            <Muted>{user?.email ?? '—'}</Muted>
            <View style={styles.profileBadges}>
              {user?.role ? <Badge label={hrAlone ? 'HR' : humanizeCode(user.role)} tone="primary" /> : null}
              {user?.shop ? <Badge label={(user.shops?.length ?? 0) > 1 ? `Home shop: ${user.shop.shopName}` : user.shop.shopName} tone="default" /> : null}
            </View>
          </View>
        </Card>

        {workspaces.length > 1 ? (
          <>
            <Subtitle>Workspaces</Subtitle>
            <View style={styles.group}>
              {workspaces.map((w) => (
                <ListRow
                  key={w.companyId}
                  left={<IconCircle name="business-outline" tone={w.active ? 'primary' : 'default'} size={36} />}
                  title={w.companyName}
                  subtitle={[humanizeCode(w.role), waiting[w.companyId] ? `${waiting[w.companyId]} not sent yet` : null].filter(Boolean).join(' · ')}
                  right={w.active ? <Badge label="Current" tone="primary" /> : switchingTo === w.companyId ? <Badge label="Switching…" tone="default" /> : undefined}
                  onPress={w.active || switchingTo ? undefined : () => handleSwitch(w.companyId, w.companyName)}
                />
              ))}
            </View>
          </>
        ) : null}

        {hrAlone ? null : <WorkingShop />}

        {hrAlone ? null : <PlanCard />}

        <Subtitle>Preferences</Subtitle>
        <View style={styles.group}>
          <ListRow
            left={<IconCircle name="notifications-outline" tone="default" size={36} />}
            title="Notifications"
            subtitle="What you are told about"
            onPress={() => router.push('/settings/notifications' as Href)}
          />
          <ListRow
            left={<IconCircle name="lock-closed-outline" tone={lockOn ? 'success' : 'default'} size={36} />}
            title="App lock"
            subtitle={lockOn ? `Locks after ${lockAfter} minute${lockAfter === 1 ? '' : 's'} away` : canLock ? 'Off' : 'Needs a screen lock on this phone'}
            right={<Badge label={lockOn ? 'On' : 'Off'} tone={lockOn ? 'success' : 'default'} />}
            onPress={() => router.push('/settings/app-lock' as Href)}
          />
          <ListRow
            left={<IconCircle name="shield-checkmark-outline" tone="default" size={36} />}
            title="Security"
            subtitle={hrAlone ? 'Where you’re signed in, Google, password, two-step' : 'Where you’re signed in, number, Google, password, two-step'}
            onPress={() => router.push('/settings/security' as Href)}
          />
          {!readOnly && hasPermission(user, 'company:write') && hasPermission(user, 'shop:write') ? (
            <ListRow
              left={<IconCircle name="storefront-outline" tone="default" size={36} />}
              title="Business details"
              subtitle="Name, GSTIN and address on your bills"
              onPress={() => router.push('/settings/business' as Href)}
            />
          ) : null}
          {/* Also once the plan has ended: switching somebody off goes on working. */}
          {hasPeople && hasPermission(user, 'user:manage') ? (
            <ListRow
              left={<IconCircle name="people-outline" tone="default" size={36} />}
              title="People"
              subtitle="Who works here, their role and shop, invitations"
              onPress={() => router.push('/people' as Href)}
            />
          ) : null}
          {hasPermission(user, 'product:read') ? (
            <ListRow
              left={<IconCircle name="barcode-outline" tone="default" size={36} />}
              title="Barcode mappings"
              subtitle="Barcodes linked to products"
              onPress={() => router.push('/(app)/barcode-management' as Href)}
            />
          ) : null}
        </View>

        {user?.shop ? (
          <>
            <Subtitle>{(user.shops?.length ?? 0) > 1 ? 'Home shop' : 'Shop'}</Subtitle>
            <Card>
              <DetailField label="Name" value={user.shop.shopName} />
              <DetailField label="Number" value={user.shop.shopNumber} />
              <DetailField label="Contact" value={user.shop.contactPerson} />
            </Card>
          </>
        ) : null}

        <Subtitle>{hrAlone ? 'Your account' : 'Help and your account'}</Subtitle>
        <View style={styles.group}>
          {hrAlone ? null : (
            <ListRow
              left={<IconCircle name="help-buoy-outline" tone="default" size={36} />}
              title="Help and support"
              onPress={() => router.push('/support' as Href)}
            />
          )}
          <ListRow
            left={<IconCircle name="document-text-outline" tone="default" size={36} />}
            title="Terms of Service"
            onPress={() => void Linking.openURL(`${getWebOrigin()}/terms`)}
          />
          <ListRow
            left={<IconCircle name="shield-outline" tone="default" size={36} />}
            title="Privacy Policy"
            onPress={() => void Linking.openURL(`${getWebOrigin()}/privacy`)}
          />
          <ListRow
            left={<IconCircle name="trash-outline" tone="danger" size={36} />}
            title="Delete my account"
            onPress={() => router.push('/settings/delete-account' as Href)}
          />
        </View>

        <Subtitle>About</Subtitle>
        <Card>
          <DetailField label="Version" value={appVersion() ?? 'unknown'} />
          <DetailField label="Server" value={Constants.expoConfig?.extra?.apiUrl ?? '—'} />
          {/* Test builds only: to see that a report from this phone reaches the crash service. */}
          {crashReportingOn && showsTestLabel(currentVariant()) ? (
            <Button
              label="Send a test report"
              variant="ghost"
              size="sm"
              onPress={() => {
                reportError(new TypeError('Test report from Settings'));
                showToast('Test report sent', 'info');
              }}
            />
          ) : null}
        </Card>

        <View style={styles.signOutWrap}>
          <Button label="Sign out" variant="danger" onPress={() => void handleSignOut()} />
        </View>
      </ScrollView>
    </Screen>
  );
}

/** The shop that lists show and new documents start with, for who may work in several. It is asked about only here: HR names no shops. */
function WorkingShop() {
  const { shops, shopId, listShopId, across, canChoose } = useShopScope();
  const [isChoosing, setChoosing] = useState(false);
  if (!canChoose) return null;
  const now = shops.find(({ id }) => id === shopId)?.shopName;
  return (
    <>
      <Subtitle>Working shop</Subtitle>
      <View style={styles.group}>
        <ListRow
          left={<IconCircle name="storefront-outline" tone="primary" size={36} />}
          title={shopLabel(shops, listShopId) ?? 'Choose a shop'}
          subtitle={across && now ? `New documents go to ${now}` : 'What lists show and new documents start with'}
          onPress={() => setChoosing(true)}
        />
      </View>
      <WorkingShopSheet visible={isChoosing} onClose={() => setChoosing(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  signOutWrap: { marginTop: spacing.xl },
  profile: { flexDirection: 'row', alignItems: 'center', gap: spacing.base },
  avatar: {
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.onPrimary, fontSize: typography.size['2xl'], fontWeight: '700' },
  profileText: { flex: 1 },
  profileName: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  profileBadges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, marginTop: spacing.sm },
  group: { borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
});
