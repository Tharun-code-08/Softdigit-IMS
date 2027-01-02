import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useIsFocused, type Href } from 'expo-router';
import { appVersion } from '@/lib/app-info';
import { AppBar } from './AppBar';
import { ListGroup } from './ListGroup';
import { Badge, Button, IconCircle, ListRow, Screen } from './ui';
import { useApprovalsWaiting } from './ApprovalsWaiting';
import { requestSignOut } from './SignOutSheet';
import { switchApp, useLinkFilter, useOtherApps } from '@/hooks/use-apps';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { useHrWaiting } from '@/hooks/use-hr-waiting';
import { useSupportUnread } from '@/hooks/use-support';
import { useAssistantStatus } from '@/hooks/use-assistant';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useShopScope } from '@/hooks/use-shop-scope';
import { waitingWords } from '@/lib/hr/approval-counts';
import { countLabel } from '@/lib/notification-rules';
import { openAskAi } from '@/lib/open-ask-ai';
import { MORE_WORDS, TAB_WORDS } from '@/lib/shell-words';
import { badgeText } from '@/lib/support-chat';
import { phoneApp, type PhoneAppId, type PhoneLink } from '@/lib/apps/manifest';
import { useAuthStore } from '@/store/authStore';
import { humanizeCode } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

/**
 * A More tab (mobile 2.1): account, the other app this person can open (approved choice 2), then
 * every other area of this app grouped by purpose, from the phone's page list.
 */
export function AppMore({ app }: { app: PhoneAppId }) {
  const user = useAuthStore((s) => s.user);
  const visible = useLinkFilter();
  const others = useOtherApps(app);
  const focused = useIsFocused();
  const room = useAskAiRoom();
  // Whoever may work in several shops is told which one is theirs, as the bar on top says which one they work in.
  const { shops } = useShopScope();
  const ownShop = user?.shop ? (shops.length > 1 ? MORE_WORDS.homeShop(user.shop.shopName) : user.shop.shopName) : null;
  // Shown only where the workspace has support chat on; the badge is the server's unread count, shared with the web.
  const support = useSupportUnread();
  const supportBadge = badgeText(support.data);
  const assistant = useAssistantStatus();
  const assistantOff = usePhoneSwitchedOff('assistant');
  // The documents have a tab of their own.
  const sections = phoneApp(app).sections.filter((s) => s.tab !== 'documents');
  const initial = (user?.name ?? '?').trim().charAt(0).toUpperCase();

  async function signOut() {
    if (await requestSignOut()) router.replace('/(auth)/sign-in' as Href);
  }

  return (
    <Screen style={styles.screen}>
      <AppBar title={TAB_WORDS.more} app={app} />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing['2xl'] + room }]}>
        <ListGroup>
          <ListRow
            left={
              <View style={styles.avatar}>
                <Text style={styles.avatarText} maxFontSizeMultiplier={typography.most.chip}>{initial}</Text>
              </View>
            }
            title={user?.name ?? MORE_WORDS.account}
            subtitle={[user?.role ? humanizeCode(user.role) : null, ownShop].filter(Boolean).join(' · ')}
            onPress={() => router.push('/settings' as Href)}
          />
        </ListGroup>

        <ListGroup>
          {assistant.data?.switchedOff || assistantOff ? null : (
            <ListRow
              left={<IconCircle name="sparkles-outline" tone="primary" size={36} />}
              title={MORE_WORDS.askAi}
              subtitle={MORE_WORDS.askAiAbout}
              onPress={() => openAskAi()}
            />
          )}
          {support.data?.available ? (
            <ListRow
              left={<IconCircle name="chatbubbles-outline" tone="primary" size={36} />}
              title={MORE_WORDS.support}
              subtitle={supportBadge ? MORE_WORDS.supportNews : MORE_WORDS.supportAbout}
              right={supportBadge ? <Badge label={supportBadge} tone="primary" /> : undefined}
              onPress={() => router.push('/support' as Href)}
            />
          ) : null}
        </ListGroup>

        {others.length > 0 ? (
          <ListGroup title={MORE_WORDS.apps}>
            {/* The tab stays loaded behind the others: the number of HR is asked for only while it can be seen. */}
            {others.map((id) => (id === 'hr' && focused ? <OpenHrRow key={id} /> : <OpenAppRow key={id} id={id} />))}
          </ListGroup>
        ) : null}

        {sections.map((section) => {
          const links = section.links.filter(visible);
          if (links.length === 0) return null;
          return (
            <ListGroup key={section.id} title={section.title}>
              {links.map((link) => (link.id === 'approvals' && focused ? <ApprovalsRow key={link.id} link={link} /> : <LinkRow key={link.id} link={link} />))}
            </ListGroup>
          );
        })}

        <Button label={MORE_WORDS.signOut} variant="secondary" icon="log-out-outline" onPress={() => void signOut()} />
        <Text style={styles.version}>{MORE_WORDS.version(appVersion() ?? MORE_WORDS.noVersion)}</Text>
      </ScrollView>
    </Screen>
  );
}

/** `waiting`: what waits there, in words, and its number where it is known. */
function LinkRow({ link, waiting }: { link: PhoneLink; waiting?: { label: string; count: number | null } | null }) {
  return (
    <ListRow
      left={<IconCircle name={link.icon} tone="default" size={36} />}
      title={link.label}
      subtitle={waiting?.label}
      right={waiting?.count ? <Badge label={countLabel(waiting.count)} tone="primary" /> : undefined}
      onPress={() => router.push(link.route)}
    />
  );
}

/** The tab stays loaded behind the others: the number is asked for only while it can be seen. */
function ApprovalsRow({ link }: { link: PhoneLink }) {
  return <LinkRow link={link} waiting={useApprovalsWaiting()} />;
}

/** `waiting`: how many wait there for an answer. */
function OpenAppRow({ id, waiting = 0 }: { id: PhoneAppId; waiting?: number }) {
  return (
    <ListRow
      left={<IconCircle name={phoneApp(id).icon} tone="primary" size={36} />}
      title={MORE_WORDS.open(phoneApp(id).title)}
      subtitle={waiting > 0 ? waitingWords(waiting) : undefined}
      right={waiting > 0 ? <Badge label={countLabel(waiting)} tone="primary" /> : undefined}
      onPress={() => switchApp(id)}
    />
  );
}

function OpenHrRow() {
  const waiting = useHrWaiting() ?? 0;
  return <OpenAppRow id="hr" waiting={waiting} />;
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base },
  avatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { color: colors.onPrimary, fontSize: typography.size.lg, fontWeight: '700' },
  version: { textAlign: 'center', color: colors.muted, fontSize: typography.size.xs, marginTop: spacing.base },
});
