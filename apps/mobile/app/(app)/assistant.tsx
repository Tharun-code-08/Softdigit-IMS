import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Button, Card, KeyboardAvoider, Muted, Screen } from '@/components/ui';
import { SelectSheet } from '@/components/SelectSheet';
import { useAskAssistant, useAssistantDraft, useAssistantStatus, useAttachToAssistant, useDecideDraft, type PickedFile } from '@/hooks/use-assistant';
import { ASSISTANT_SUGGESTIONS, attachedTurn, boldSegments, fileKind, fileProblem, mimeFor, type AssistantDraft, type AssistantTurn } from '@/lib/assistant';
import { getApiErrorMessage } from '@/lib/api-error';
import { newIdempotencyKey } from '@/lib/idempotency';
import { isOnline } from '@/lib/network';
import { useAssistantStore } from '@/store/assistantStore';
import { colors, radius, spacing, typography } from '@/theme';

/** Text with **bold** pieces, as styled Text (never markup). */
function Formatted({ text, style }: { text: string; style?: object }) {
  return (
    <Text style={[styles.body, style]}>
      {boldSegments(text).map((part, i) => (
        <Text key={i} style={part.bold ? styles.bold : undefined}>
          {part.text}
        </Text>
      ))}
    </Text>
  );
}

/** A draft with Approve and Cancel. Approving a payment asks the phone to confirm it's you first. */
function DraftCard({ draft, busy, onApprove, onCancel }: { draft: AssistantDraft; busy: 'approve' | 'cancel' | null; onApprove: () => void; onCancel: () => void }) {
  return (
    <Card style={styles.draft}>
      <Text style={styles.draftLabel}>{`Draft #${draft.taskNumber} · waiting for you`}</Text>
      <Formatted text={draft.summary} />
      <View style={styles.draftButtons}>
        <View style={styles.flex}>
          <Button label="Approve" icon={draft.stepUp ? 'finger-print-outline' : 'checkmark'} onPress={onApprove} loading={busy === 'approve'} disabled={busy !== null} />
        </View>
        <View style={styles.flex}>
          <Button label="Cancel" variant="secondary" onPress={onCancel} loading={busy === 'cancel'} disabled={busy !== null} />
        </View>
      </View>
      <Muted style={styles.small}>
        {draft.stepUp ? 'This records money. You’ll confirm it’s you before it’s saved.' : 'Nothing is saved until you approve. Ask in the chat to change it.'}
      </Muted>
    </Card>
  );
}

const ATTACH_OPTIONS = [
  { value: 'camera', label: 'Take a photo', description: 'A bill, an order list or a price list' },
  { value: 'library', label: 'Choose a photo' },
  { value: 'file', label: 'Choose a file', description: 'Excel, CSV or PDF' },
];

/**
 * Ask AI on the phone (AI-6): the same assistant as the website, as the signed-in user. It answers from the
 * company's data and drafts changes; each draft is a card, and nothing changes until Approve. Files work as in
 * the website: a spreadsheet goes through Data import, a photo or PDF is read and turned into a draft.
 */
export default function AssistantScreen() {
  const { turns, add, clear } = useAssistantStore();
  const [text, setText] = useState('');
  const [picking, setPicking] = useState(false);
  const [attaching, setAttaching] = useState<string | null>(null);
  const listRef = useRef<FlatList<AssistantTurn>>(null);
  const status = useAssistantStatus();
  const pending = useAssistantDraft();
  const ask = useAskAssistant();
  const decide = useDecideDraft();
  const attachFile = useAttachToAssistant();
  const unavailable = status.data?.available === false;
  const switchedOff = status.data?.switchedOff === true;
  const readsDocuments = status.data?.readsDocuments === true;
  const draft = pending.data && pending.data.status === 'WAITING_APPROVAL' ? pending.data : null;
  const busy = ask.isPending || attaching !== null;
  const options = useMemo(() => (readsDocuments ? ATTACH_OPTIONS : ATTACH_OPTIONS.filter((o) => o.value === 'file').map((o) => ({ ...o, description: 'Excel or CSV' }))), [readsDocuments]);

  useEffect(() => {
    const t = setTimeout(() => listRef.current?.scrollToEnd({ animated: true }), 50);
    return () => clearTimeout(t);
  }, [turns.length, draft?.id, busy]);

  async function send(question: string) {
    const message = question.trim();
    if (!message || busy) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Connect to the internet to ask.');
    const history = useAssistantStore.getState().turns;
    setText('');
    add({ role: 'user', text: message });
    try {
      const reply = await ask.mutateAsync({ message, history });
      add({ role: 'assistant', text: reply.reply, ...(reply.sig ? { sig: reply.sig } : {}) });
    } catch (err) {
      add({ role: 'assistant', text: getApiErrorMessage(err, 'The assistant could not answer. Check your connection and try again.') });
    }
  }

  async function decideDraft(how: 'approve' | 'cancel') {
    if (!draft) return;
    if (!isOnline()) return void Alert.alert('You’re offline', 'Connect to the internet and try again.');
    try {
      const outcome = await decide.mutateAsync({ id: draft.id, how });
      add({ role: 'assistant', text: outcome.reply });
    } catch (err) {
      Alert.alert(how === 'approve' ? 'Not approved' : 'Not cancelled', getApiErrorMessage(err, 'That did not go through. Try again.'));
    }
  }

  async function pick(source: string) {
    setPicking(false);
    let file: (PickedFile & { size?: number | null }) | null = null;
    if (source === 'file') {
      const result = await DocumentPicker.getDocumentAsync({
        type: readsDocuments ? ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'application/pdf', 'image/*'] : ['text/csv', 'text/comma-separated-values', 'application/vnd.ms-excel', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
        copyToCacheDirectory: true,
        multiple: false,
      });
      const asset = result.canceled ? null : result.assets[0];
      if (asset) file = { uri: asset.uri, name: asset.name, type: mimeFor(asset.name, asset.mimeType), size: asset.size };
    } else {
      const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
      if (!permission.granted) {
        return void Alert.alert('No access', source === 'camera' ? 'Allow the camera in your phone’s settings to take a photo.' : 'Allow photos in your phone’s settings to pick one.');
      }
      const opts: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.7, exif: false };
      const result = source === 'camera' ? await ImagePicker.launchCameraAsync(opts) : await ImagePicker.launchImageLibraryAsync(opts);
      const asset = result.canceled ? null : result.assets[0];
      if (asset) {
        const type = asset.mimeType ?? 'image/jpeg';
        file = { uri: asset.uri, name: asset.fileName ?? `photo.${type.split('/')[1] ?? 'jpg'}`, type, size: asset.fileSize };
      }
    }
    if (file) await sendFile(file);
  }

  async function sendFile(file: PickedFile & { size?: number | null }) {
    const problem = fileProblem({ name: file.name, size: file.size, mimeType: file.type }, readsDocuments);
    if (problem) return void Alert.alert('Can’t send that file', problem);
    if (!isOnline()) return void Alert.alert('You’re offline', 'Connect to the internet to send a file.');
    const note = text.trim().slice(0, 500);
    setText('');
    add({ role: 'user', text: attachedTurn(file.name, note) });
    setAttaching(file.name);
    try {
      const reply = await attachFile.mutateAsync({ file: { uri: file.uri, name: file.name, type: file.type }, note, key: newIdempotencyKey() });
      if ('kind' in reply) {
        add({ role: 'assistant', text: reply.reply, ...(reply.sig ? { sig: reply.sig } : {}) });
      } else if (reply.status === 'draft' && reply.draft) {
        add({ role: 'assistant', text: `I checked ${file.name}. Approve the card below to add it, or Cancel.` });
      } else if (reply.status === 'checking') {
        add({ role: 'assistant', text: `${file.name} is still being checked. You can follow it in Data import on the website.` });
      } else {
        add({ role: 'assistant', text: reply.link ? `${reply.reply}\n\nYou can see every row in Data import on the website.` : reply.reply });
      }
    } catch (err) {
      add({ role: 'assistant', text: getApiErrorMessage(err, 'The file could not be sent. Check your connection and try again.') });
    } finally {
      setAttaching(null);
    }
  }

  const header = (
    <View style={styles.intro}>
      {unavailable ? (
        <Card style={styles.notice}>
          <Text style={styles.noticeText}>
            {switchedOff
              ? 'The AI assistant is turned off for your workspace. For help, use Contact support.'
              : `The assistant isn’t set up yet. An administrator needs to add the AI provider key on the server.${'\n'}You can still send an Excel or CSV file to import.`}
          </Text>
        </Card>
      ) : null}
      {turns.length === 0 ? (
        <>
          <Muted>Ask about your stock, sales, purchases or how to do something. I can also prepare orders, receipts, payments and new products for you to approve.</Muted>
          <Muted style={styles.introLine}>
            {readsDocuments ? 'Tap the paperclip to send a photo of a bill, an order list, or an Excel, CSV or PDF file.' : 'Tap the paperclip to send an Excel or CSV file of products, suppliers, customers or opening stock.'}
          </Muted>
          {!unavailable
            ? ASSISTANT_SUGGESTIONS.map((s) => (
                <Pressable key={s} onPress={() => void send(s)} disabled={busy} style={({ pressed }) => [styles.suggestion, pressed && styles.pressed]} accessibilityRole="button">
                  <Text style={styles.suggestionText}>{s}</Text>
                </Pressable>
              ))
            : null}
        </>
      ) : null}
    </View>
  );

  const footer = (
    <View>
      {draft ? <DraftCard draft={draft} busy={decide.isPending ? (decide.variables?.how ?? null) : null} onApprove={() => void decideDraft('approve')} onCancel={() => void decideDraft('cancel')} /> : null}
      {busy ? (
        <View style={styles.thinking} accessibilityRole="progressbar" accessibilityLabel={attaching ? `${fileKind(attaching) === 'spreadsheet' ? 'Checking' : 'Reading'} ${attaching}` : 'Thinking'}>
          <ActivityIndicator color={colors.primary} />
          <Muted>{attaching ? `${fileKind(attaching) === 'spreadsheet' ? 'Checking' : 'Reading'} ${attaching}…` : 'Thinking…'}</Muted>
        </View>
      ) : null}
    </View>
  );

  return (
    <Screen>
      <Stack.Screen
        options={{
          title: 'Ask AI',
          headerRight: () =>
            turns.length ? (
              <Pressable onPress={clear} disabled={busy} accessibilityRole="button" accessibilityLabel="Start a new chat" hitSlop={8}>
                <Text style={styles.newChat}>New chat</Text>
              </Pressable>
            ) : null,
        }}
      />
      <KeyboardAvoider resetKey={picking}>
        <FlatList
          ref={listRef}
          data={turns}
          keyExtractor={(_, i) => String(i)}
          contentContainerStyle={styles.list}
          ListHeaderComponent={header}
          ListFooterComponent={footer}
          keyboardShouldPersistTaps="handled"
          renderItem={({ item }) => (
            <View style={[styles.row, item.role === 'user' ? styles.rowUser : styles.rowAssistant]}>
              <View style={[styles.bubble, item.role === 'user' ? styles.bubbleUser : styles.bubbleAssistant]}>
                {item.role === 'user' ? <Text style={[styles.body, styles.userText]}>{item.text}</Text> : <Formatted text={item.text} />}
              </View>
            </View>
          )}
        />
        <View style={styles.composer}>
          <Pressable onPress={() => setPicking(true)} disabled={busy || switchedOff} style={({ pressed }) => [styles.iconButton, pressed && styles.pressed, (busy || switchedOff) && styles.disabled]} accessibilityRole="button" accessibilityLabel={readsDocuments ? 'Send a photo or a file' : 'Send an Excel or CSV file'}>
            <Ionicons name="attach" size={22} color={colors.text} />
          </Pressable>
          <TextInput
            value={text}
            onChangeText={setText}
            placeholder={switchedOff ? 'AI is turned off' : unavailable ? 'The assistant is not set up yet' : 'Ask about stock, sales, purchases…'}
            placeholderTextColor={colors.muted}
            editable={!unavailable}
            multiline
            maxLength={2000}
            style={styles.input}
            accessibilityLabel="Ask the AI assistant"
          />
          <Pressable
            onPress={() => void send(text)}
            disabled={!text.trim() || busy || unavailable}
            style={({ pressed }) => [styles.sendButton, pressed && styles.pressedPrimary, (!text.trim() || busy || unavailable) && styles.disabled]}
            accessibilityRole="button"
            accessibilityLabel="Send"
          >
            <Ionicons name="send" size={18} color={colors.onPrimary} />
          </Pressable>
        </View>
        <Text style={styles.footnote}>AI can make mistakes. Nothing changes until you press Approve.</Text>
      </KeyboardAvoider>
      <SelectSheet visible={picking} title="Send to Ask AI" options={options} value="" onSelect={(v) => void pick(v)} onClose={() => setPicking(false)} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  list: { padding: spacing.base, gap: spacing.sm },
  intro: { gap: spacing.sm, marginBottom: spacing.sm },
  introLine: { marginBottom: spacing.xs },
  notice: { backgroundColor: colors.warningLight },
  noticeText: { color: colors.text, fontSize: typography.size.sm },
  suggestion: { borderWidth: 1, borderColor: colors.border, borderRadius: radius.lg, paddingVertical: spacing.md, paddingHorizontal: spacing.base, backgroundColor: colors.card },
  suggestionText: { color: colors.text, fontSize: typography.size.base },
  row: { flexDirection: 'row' },
  rowUser: { justifyContent: 'flex-end' },
  rowAssistant: { justifyContent: 'flex-start' },
  bubble: { maxWidth: '86%', borderRadius: radius.xl, paddingVertical: spacing.sm, paddingHorizontal: spacing.md },
  bubbleUser: { backgroundColor: colors.primary },
  bubbleAssistant: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.border },
  body: { color: colors.text, fontSize: typography.size.base, lineHeight: typography.size.base * typography.lineHeight.normal },
  userText: { color: colors.onPrimary },
  bold: { fontWeight: typography.weight.semibold },
  draft: { borderColor: colors.primary, borderWidth: 1, backgroundColor: colors.primaryLight, gap: spacing.sm, marginTop: spacing.sm },
  draftLabel: { color: colors.primaryText, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5 },
  draftButtons: { flexDirection: 'row', gap: spacing.sm },
  small: { fontSize: typography.size.xs },
  thinking: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.sm },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: spacing.sm, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: 1, borderTopColor: colors.border, backgroundColor: colors.card },
  iconButton: { width: 44, height: 44, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, color: colors.text, fontSize: typography.size.base, backgroundColor: colors.bg },
  sendButton: { width: 44, height: 44, borderRadius: radius.md, backgroundColor: colors.primary, alignItems: 'center', justifyContent: 'center' },
  pressed: { backgroundColor: colors.pressed },
  pressedPrimary: { backgroundColor: colors.primaryDark },
  disabled: { opacity: 0.5 },
  newChat: { color: colors.primaryText, fontSize: typography.size.base, fontWeight: typography.weight.medium },
  footnote: { fontSize: typography.size.xs, color: colors.muted, textAlign: 'center', paddingVertical: spacing.xs, backgroundColor: colors.card },
});
