import { useMemo, useState } from 'react';
import { AccessibilityInfo, StyleSheet, Text, View } from 'react-native';
import { HoldButton } from './HoldButton';
import { MissingFields } from './MissingFields';
import { ReplyText } from './ReplyText';
import { Button, Card } from '@/components/ui';
import { useDecideDraft, type DecisionInput } from '@/hooks/use-assistant';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useShopScope } from '@/hooks/use-shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { draftGate, draftState, isDraftOver, plainText, type AssistantDraft } from '@/lib/assistant';
import { canRetry, confirmKind } from '@/lib/assistant-draft';
import { fieldKey, fieldsReady, stillAsked, type FieldAnswer } from '@/lib/assistant-fields';
import { CARD_WORDS, REVIEW_WORDS } from '@/lib/assistant-words';
import { formatCurrency } from '@/lib/format';
import { headBlockers, linesToCheck, shopLeftOut } from '@/lib/list-draft';
import { useAssistantStore } from '@/store/assistantStore';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  draft: AssistantDraft;
  /** The chat that holds the draft. */
  chatId: string;
  /** Offline, or the chat is busy. */
  disabled: boolean;
  /** Lists switched off for phones. */
  listsOff: boolean;
  /** Under the line-by-line check: the summary and the way into the check are already on screen. */
  inReview?: boolean;
  /** Something typed is not saved yet: nothing is approved. */
  unsaved?: boolean;
  onReview?: () => void;
  onSeePhoto?: () => void;
  /** Called once the server says the draft is no longer waiting. */
  onOver?: () => void;
};

/** A draft with what may be done with it here. It stays after a refusal and says what the server said. */
export function DraftCard({ draft, chatId, disabled, listsOff, inReview, unsaved, onReview, onSeePhoto, onOver }: Props) {
  const decide = useDecideDraft();
  const held = useAssistantStore((s) => s.fields[draft.id]);
  const setFields = useAssistantStore((s) => s.setFields);
  const note = useAssistantStore((s) => s.notes[draft.id]);
  const setNote = useAssistantStore((s) => s.setNote);
  const [pressed, setPressed] = useState<DecisionInput['how'] | null>(null);

  const planEnded = useReadOnlyPlan();
  const gate = draftGate(draft, { listsOff, planEnded });
  const fields = useMemo(() => (held && draft.list ? stillAsked(held, draft.list) : (held ?? [])), [held, draft.list]);
  const busy = decide.isPending ? pressed : null;
  const off = disabled || busy !== null;
  const approveOff = off || !!unsaved || !fieldsReady(fields);
  const how = confirmKind(draft);
  const retry = canRetry(draft) && !listsOff && !planEnded;
  const toCheck = draft.list ? linesToCheck(draft.list) : 0;
  const blockers = draft.list ? headBlockers(draft.list) : [];
  const { shops } = useShopScope();
  const shop = draft.list && shops.length > 1 ? shopLeftOut(draft.list, draft.summary) : null;

  async function run(action: DecisionInput['how']) {
    setPressed(action);
    try {
      const result = await decide.mutateAsync({ chatId, draftId: draft.id, how: action });
      if (result.kind !== 'replied') return;
      AccessibilityInfo.announceForAccessibility(plainText(result.decision.reply));
      if (isDraftOver(result.decision)) onOver?.();
    } catch (err) {
      setNote(draft.id, getApiErrorMessage(err, CARD_WORDS.failed));
    }
  }

  function answer(key: string, value: FieldAnswer) {
    setFields(draft.id, (all) => all.map((entry) => (fieldKey(entry.field) === key ? { ...entry, value } : entry)));
  }

  return (
    <Card style={styles.draft}>
      <Text style={styles.label} accessibilityRole="header">
        {CARD_WORDS.heading(draft.taskNumber, draftState(draft))}
      </Text>
      {inReview ? null : <ReplyText text={draft.summary} />}
      {draft.list && !inReview ? (
        <View style={styles.facts}>
          {shop ? <Text style={styles.fact}>{REVIEW_WORDS.warehouse(shop)}</Text> : null}
          {draft.list.total !== null ? <Text style={styles.fact}>{CARD_WORDS.total(formatCurrency(draft.list.total))}</Text> : null}
          {toCheck ? <Text style={styles.warn}>{CARD_WORDS.toCheck(toCheck)}</Text> : null}
          {blockers.slice(0, 2).map((text) => (
            <Text key={text} style={styles.warn}>
              {text}
            </Text>
          ))}
        </View>
      ) : null}
      {fields.length && gate.cancel ? <MissingFields held={fields} disabled={off} onChange={answer} /> : null}
      {note ? (
        <View style={styles.note} accessibilityRole="alert" accessibilityLiveRegion="polite">
          <Text style={styles.noteText}>{plainText(note)}</Text>
        </View>
      ) : null}
      {!inReview && ((gate.review && onReview) || (draft.list && onSeePhoto)) ? (
        <View style={styles.row}>
          {gate.review && onReview && draft.list ? (
            <View style={styles.flex}>
              <Button label={CARD_WORDS.review(draft.list.lines.length)} variant="secondary" icon="list-outline" onPress={onReview} disabled={off} />
            </View>
          ) : null}
          {draft.list && onSeePhoto ? (
            <View style={styles.flex}>
              <Button label={CARD_WORDS.seePhoto} variant="secondary" icon="image-outline" onPress={onSeePhoto} />
            </View>
          ) : null}
        </View>
      ) : null}
      {retry ? <Button label={CARD_WORDS.retry} onPress={() => void run('retry')} loading={busy === 'retry'} disabled={off} /> : null}
      {gate.approve && how === 'hold' ? <HoldButton onDone={() => void run('approve')} disabled={approveOff} loading={busy === 'approve'} /> : null}
      {gate.cancel || (gate.approve && how !== 'hold') ? (
        <View style={styles.row}>
          {gate.cancel ? (
            <View style={styles.flex}>
              <Button label={CARD_WORDS.cancel} accessibilityLabel={CARD_WORDS.cancelLabel} variant="secondary" onPress={() => void run('cancel')} loading={busy === 'cancel'} disabled={off} />
            </View>
          ) : null}
          {gate.approve && how !== 'hold' ? (
            <View style={styles.flex}>
              <Button label={CARD_WORDS.approve} icon={how === 'fingerprint' ? 'finger-print-outline' : 'checkmark'} onPress={() => void run('approve')} loading={busy === 'approve'} disabled={approveOff} />
            </View>
          ) : null}
        </View>
      ) : null}
      <Text style={styles.hint}>{gate.note}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  draft: { borderColor: colors.primary, backgroundColor: colors.primaryLight, gap: spacing.sm, marginTop: spacing.sm, marginBottom: 0 },
  label: { color: colors.primaryText, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5 },
  facts: { gap: 2 },
  fact: { color: colors.text, fontSize: typography.size.base, fontWeight: typography.weight.semibold },
  warn: { color: colors.text, fontSize: typography.size.sm },
  note: { backgroundColor: colors.warningLight, borderRadius: radius.md, padding: spacing.sm },
  noteText: { color: colors.text, fontSize: typography.size.sm },
  row: { flexDirection: 'row', gap: spacing.sm },
  hint: { color: colors.muted, fontSize: typography.size.xs },
});
