import { useState } from 'react';
import { ActivityIndicator, Image, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, Stack } from 'expo-router';
import { askOverDraft } from '@/components/assistant/ask-over-draft';
import { HeaderBackButton } from '@/components/HeaderButtons';
import { showToast } from '@/components/Toast';
import { NotOnThisPhone } from '@/components/Unavailable';
import { Button, EmptyState, Input, Muted, Screen } from '@/components/ui';
import { useAssistantChats, useAssistantStatus, useAssistantUsage } from '@/hooks/use-assistant';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSharedPages } from '@/hooks/use-shared-pages';
import { useShopScope } from '@/hooks/use-shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { limitReachedWords } from '@/lib/assistant';
import { CHAT_WORDS, PAPER_WORDS, PHOTO_WORDS, SHARE_WORDS } from '@/lib/assistant-words';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { PHOTO_NOTE_MAX, photoLimits } from '@/lib/chat-photos';
import { companyName, contextLine, shopLabel } from '@/lib/context-line';
import { useIsOnline } from '@/lib/network';
import { goOnInChat } from '@/lib/open-ask-ai';
import { keepPaper, sendPapers } from '@/lib/send-papers';
import { useArrivalStore } from '@/store/arrivalStore';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Who is signed in, and in which company. */
const openedFor = () => {
  const { user } = useAuthStore.getState();
  return user ? `${user.id}:${user.companyId ?? ''}` : null;
};

/**
 * A paper that another app has shared, such as a bill from WhatsApp. It says in which company it will be read, and nothing is sent or paid for before the
 * tap. Then it goes into a new chat of Ask AI, the same way as one that was photographed there (lib/send-papers).
 */
export default function ShareInScreen() {
  const user = useAuthStore((s) => s.user);
  const { shops, listShopId } = useShopScope();
  const isOff = usePhoneSwitchedOff('assistant');
  const photosOff = usePhoneSwitchedOff('assistant-photos');
  const planEnded = useReadOnlyPlan();
  const online = useIsOnline();
  const status = useAssistantStatus();
  const answers = status.data;
  const ready = answers !== undefined && answers.switchedOff !== true;
  const usage = useAssistantUsage(ready).data;
  const draft = useAssistantChats(ready).data?.waitingDraft ?? null;
  const limits = photoLimits(answers?.photos);
  const { paper, hand } = useSharedPages(limits);
  const [openedIn] = useState(openedFor);
  const [busy, setBusy] = useState(false);
  /** Something else can be shared over the open page: what was typed and said belongs to the paper before it. */
  const [about, setAbout] = useState<{ key: string; note: string; problem: string | null }>({ key: '', note: '', problem: null });
  const key = paper?.key ?? '';
  const { note, problem } = about.key === key ? about : { note: '', problem: null };
  const [mine, setMine] = useState('');
  /** It can be somebody else's: nothing of it is shown before the answer. */
  const isUnseen = paper !== null && paper.isFromBefore && mine !== key;

  const header = <Stack.Screen options={{ title: SHARE_WORDS.title, headerShown: true, headerLeft: () => <HeaderBackButton icon="close" label={SHARE_WORDS.close} /> }} />;
  if (isOff) {
    return (
      <>
        {header}
        <NotOnThisPhone />
      </>
    );
  }

  /** In the words of the chat. Without an answer, such as with no signal, it can be kept all the same: that is asked again before it goes. */
  const refusal = planEnded ? READ_ONLY_MESSAGE
    : answers?.switchedOff === true ? CHAT_WORDS.off
    : answers && !answers.available ? CHAT_WORDS.notSetUp
    : photosOff || (answers && answers.readsDocuments !== true) ? CHAT_WORDS.photosPaused
    : usage?.state === 'reached' ? limitReachedWords(usage)
    : null;
  const pages = isUnseen ? [] : (paper?.photos.slice(0, limits.pages) ?? []);
  const canRead = pages.length > 0 && refusal === null;
  const close = () => (router.canGoBack() ? router.back() : router.replace('/'));

  /** True once the phone has the paper, or it is not wanted any more. */
  async function readIt(): Promise<boolean> {
    if (!paper || !canRead) return false;
    setBusy(true);
    setAbout({ key, note, problem: null });
    try {
      if (draft) {
        const chosen = await askOverDraft(draft);
        if (chosen === 'open') {
          goOnInChat(draft.chatId);
          showToast(SHARE_WORDS.again, 'info', 5000);
          return true;
        }
        if (chosen !== 'read') return false;
      }
      // The question can have stood there while the company was changed.
      if (openedFor() !== openedIn) return true;
      await keepPaper({ photos: pages, note, chatId: null, key, ...(draft ? { over: draft.id } : {}) });
      // Gone back meanwhile, they stay where they are. The paper goes all the same.
      if (useArrivalStore.getState().isShareOpen) goOnInChat(null);
      if (online) void sendPapers().catch(() => undefined);
      else showToast(PAPER_WORDS.kept, 'info', 4000);
      return true;
    } catch (err) {
      setAbout({ key, note, problem: getApiErrorMessage(err, PAPER_WORDS.notKept) });
      return false;
    } finally {
      setBusy(false);
    }
  }

  const said = isUnseen ? null : (problem ?? paper?.problem ?? null);
  return (
    <Screen
      footer={
        <View style={styles.buttons}>
          {canRead ? <Button label={SHARE_WORDS.read} icon="sparkles-outline" loading={busy} disabled={busy} onPress={() => void hand(readIt)} /> : null}
          {isUnseen ? <Button label={SHARE_WORDS.mine} onPress={() => setMine(key)} /> : null}
          <Button label={SHARE_WORDS.close} variant={canRead || isUnseen ? 'ghost' : 'secondary'} disabled={busy} onPress={close} />
        </View>
      }
    >
      {header}
      <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Text style={styles.where}>{contextLine(companyName(user), shopLabel(shops, listShopId))}</Text>
        {paper === null ? (
          <View style={styles.opening}>
            <ActivityIndicator color={colors.primary} />
            <Muted>{SHARE_WORDS.opening}</Muted>
          </View>
        ) : null}
        {paper?.empty ? <EmptyState icon="share-outline" message={SHARE_WORDS[paper.empty]} /> : null}
        {isUnseen ? <Text style={styles.refusal}>{SHARE_WORDS.before}</Text> : null}
        {pages.length > 0 ? (
          <>
            <View style={styles.pages}>
              {pages.map(({ uri }, index) => <Image key={uri} source={{ uri }} style={styles.page} resizeMode="cover" accessibilityLabel={PHOTO_WORDS.page(index + 1)} />)}
            </View>
            <Muted>{SHARE_WORDS.pages(pages.length)}</Muted>
          </>
        ) : null}
        {said ? <Text style={styles.problem} accessibilityRole="alert">{said}</Text> : null}
        {canRead ? <Input value={note} onChangeText={(text) => setAbout({ key, note: text, problem })} placeholder={PHOTO_WORDS.note} accessibilityLabel={PHOTO_WORDS.note} maxLength={PHOTO_NOTE_MAX} editable={!busy} /> : null}
        {canRead && usage ? <Muted>{SHARE_WORDS.uses(usage.percentUsed)}</Muted> : null}
        {refusal && !isUnseen && !paper?.empty ? <Text style={styles.refusal}>{refusal}</Text> : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  where: { color: colors.text, fontSize: typography.size.base, fontWeight: typography.weight.semibold },
  opening: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  pages: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md },
  page: { width: 132, height: 176, borderRadius: radius.md, backgroundColor: colors.cardAlt },
  problem: { color: colors.danger, fontSize: typography.size.base },
  refusal: { color: colors.text, fontSize: typography.size.base, backgroundColor: colors.warningLight, borderRadius: radius.md, padding: spacing.md },
  buttons: { gap: spacing.sm },
});
