import { useRef } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, useGlobalSearchParams, usePathname, type Href } from 'expo-router';
import { MenuSheet } from '@/components/kit/MenuSheet';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, ListRow } from '@/components/ui';
import { useJobs, useLinkFilter } from '@/hooks/use-apps';
import { useAskAi } from '@/hooks/use-ask-ai';
import { isOpenAlready, jobsInFront, MAIN_JOBS, type JobApp } from '@/lib/apps/jobs';
import { PRODUCTS } from '@/lib/apps/manifest';
import { ASK_WORDS } from '@/lib/assistant-words';
import { haptics } from '@/lib/haptics';
import { openAskAi } from '@/lib/open-ask-ai';
import { searchPage } from '@/lib/search-kinds';
import { CREATE_WORDS } from '@/lib/shell-words';
import { colors, radius, spacing, typography } from '@/theme';

/** With larger text than this two words do not fit beside each other on a small phone. */
const LARGE_TEXT = 1.3;

/** The window of the "+" in the bar of the tabs. */
export function CreateSheet({ app, visible, onClose }: { app: JobApp; visible: boolean; onClose: () => void }) {
  return (
    <MenuSheet visible={visible} title={CREATE_WORDS.title} onClose={onClose}>
      <CreateList app={app} onLeave={onClose} />
    </MenuSheet>
  );
}

/** What can be made new: the way to the scanner and to Ask AI, the main jobs as tiles, and the rest below each other. `onLeave`: closes the window it stands in. */
export function CreateList({ app, onLeave }: { app: JobApp; onLeave?: () => void }) {
  const path = usePathname();
  // The one part of an address that says which list it is.
  const { side } = useGlobalSearchParams<{ side?: string }>();
  const jobs = jobsInFront(useJobs(app), path, side);
  const canScan = useLinkFilter()(PRODUCTS);
  const askAi = useAskAi();
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  const hasLeft = useRef(false);

  /** A second tap while the window closes does nothing. */
  function leave(go: () => void) {
    if (hasLeft.current) return;
    hasLeft.current = onLeave !== undefined;
    onLeave?.();
    haptics.tap();
    go();
  }
  const open = (route: Href) =>
    leave(() => {
      if (!isOpenAlready(route, path, side)) router.push(route);
    });

  return (
    <View style={styles.list}>
      {canScan || askAi.isOffered ? (
        <View style={styles.tiles}>
          {canScan ? <Tile icon="barcode-outline" label={CREATE_WORDS.scan} isLarge={isLarge} onPress={() => open(searchPage({ app, scans: true }) as Href)} /> : null}
          {askAi.isOffered ? <Tile icon="sparkles-outline" label={ASK_WORDS.label} isLarge={isLarge} onPress={() => leave(() => openAskAi({ from: side === 'supplier' ? `${path}?side=supplier` : path }))} /> : null}
        </View>
      ) : null}
      <View style={styles.tiles}>
        {jobs.slice(0, MAIN_JOBS).map(({ id, label, icon, route }) => <Tile key={id} icon={icon} label={label} isLarge={isLarge} isJob onPress={() => open(route)} />)}
      </View>
      {jobs.length > MAIN_JOBS ? (
        <ListGroup>
          {jobs.slice(MAIN_JOBS).map(({ id, label, icon, route }) => <ListRow key={id} left={<IconCircle name={icon} tone="default" size={36} />} title={label} onPress={() => open(route)} />)}
        </ListGroup>
      ) : null}
    </View>
  );
}

function Tile({ icon, label, isLarge, isJob = false, onPress }: { icon: keyof typeof Ionicons.glyphMap; label: string; isLarge: boolean; isJob?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.tile, isLarge && styles.full, isJob && styles.job, pressed && styles.pressed]} accessibilityRole="button">
      <Ionicons name={icon} size={22} color={colors.primaryText} />
      <Text style={styles.label}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.md, paddingHorizontal: spacing.sm },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  tile: {
    flexBasis: '45%',
    flexGrow: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 56,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    backgroundColor: colors.card,
  },
  full: { flexBasis: '100%' },
  job: { backgroundColor: colors.primaryLight, borderColor: colors.primaryLight },
  pressed: { backgroundColor: colors.pressed },
  label: { flex: 1, fontSize: typography.size.base, fontWeight: '600', color: colors.text },
});
