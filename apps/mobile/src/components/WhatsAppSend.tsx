import { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { Button, Card, Input, Muted } from '@/components/ui';
import { useSendWhatsApp, useSetWhatsAppConsent, useWhatsAppConsent, useWhatsAppHistory } from '@/hooks/use-whatsapp';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { describeError } from '@/lib/errors';
import { hasPermission } from '@/lib/permissions';
import {
  latestTime,
  mobileProblem,
  onItsWay,
  panelHidden,
  reasonOf,
  sendLabel,
  statusWords,
  takesMobile,
  tickOf,
  WHATSAPP_WORDS,
  type Tick,
  type WhatsAppKind,
} from '@/lib/whatsapp-send';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

const TICKS: Record<Tick, { name: keyof typeof Ionicons.glyphMap; color: string }> = {
  waiting: { name: 'time-outline', color: colors.muted },
  sent: { name: 'checkmark', color: colors.muted },
  delivered: { name: 'checkmark-done', color: colors.muted },
  read: { name: 'checkmark-done', color: colors.primary },
  failed: { name: 'alert-circle-outline', color: colors.danger },
  skipped: { name: 'remove-circle-outline', color: colors.muted },
};

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });

/** What the last tap came to. `sent`: the send it is about, whose own line says how it goes on once it has left. */
type Said = { text: string; isProblem: boolean; sent?: string };

/**
 * A document's sends on WhatsApp: each with its ticks or why it did not go, a button to send it now or again, and the
 * customer's choice to get messages. Hidden where the workspace cannot send and never did. It says everything itself, as it
 * also stands in a window (components/kit/HandOver), which a message of the page would lie under.
 */
export function WhatsAppSend({
  kind,
  documentId,
  customerId = null,
  walkIn = false,
  walkInPhone,
  sendable = true,
  before,
}: {
  kind: WhatsAppKind;
  documentId: string;
  /** A named customer, whose choice can be changed here. Null for a walk-in buyer. */
  customerId?: string | null;
  walkIn?: boolean;
  walkInPhone?: string | null;
  /** False where the server would refuse the send (a draft or voided bill). */
  sendable?: boolean;
  /** Asked before sending; false stops it. */
  before?: () => Promise<boolean>;
}) {
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const canSend = !readOnly && (hasPermission(user, 'shop:write') || hasPermission(user, 'billing:write'));
  const canChangeConsent = !readOnly && hasPermission(user, 'shop:write');
  const query = useWhatsAppHistory(kind, documentId);
  const consentQuery = useWhatsAppConsent(walkIn ? null : customerId);
  const consent = consentQuery.data;
  const setConsent = useSetWhatsAppConsent(customerId ?? '');
  const send = useSendWhatsApp(kind, documentId);
  const [mobile, setMobile] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [said, setSaid] = useState<Said | null>(null);

  const data = query.data;
  if (panelHidden(data) || !data) return null;

  const typed = takesMobile(kind, walkIn);
  // A named customer with no mobile number, or who asked not to get messages, is refused by the server.
  const blocked =
    !walkIn && consent
      ? !consent.allowed
        ? 'The customer asked not to get WhatsApp messages.'
        : !consent.number
          ? 'Add the customer’s mobile number to send on WhatsApp.'
          : null
      : null;
  const hasLeft = said?.sent !== undefined && data.history.some(({ id, status }) => id === said.sent && status !== 'QUEUED');
  const offer = data.available && canSend && sendable && !blocked && !(!walkIn && !!customerId && consentQuery.isLoading);

  async function onSend() {
    if (typed) {
      const found = mobileProblem(mobile, walkInPhone);
      setProblem(found);
      if (found) return;
    }
    if (before && !(await before())) return;
    setSaid(null);
    send.mutate(typed && mobile.trim() ? mobile.trim() : undefined, {
      onSuccess: (row) => {
        const isSkipped = row?.status === 'SKIPPED';
        setSaid(isSkipped ? { text: row.lastError ?? statusWords(row.status), isProblem: true } : { text: WHATSAPP_WORDS.queued, isProblem: false, sent: row?.id });
      },
      onError: (err) => {
        const refusal = describeError(err);
        const isUnknown = refusal.noAnswer || (refusal.status ?? 0) >= 500;
        setSaid({ text: isUnknown ? WHATSAPP_WORDS.unknown : refusal.message, isProblem: true });
      },
    });
  }

  return (
    <Card>
      <Text style={styles.title}>{WHATSAPP_WORDS.title}</Text>
      {said && !hasLeft ? <Text style={[styles.said, said.isProblem && styles.failed]} accessibilityLiveRegion="polite">{said.text}</Text> : null}
      {data.history.length === 0 ? (
        <Muted>{WHATSAPP_WORDS.notYet}</Muted>
      ) : (
        data.history.map((row) => {
          const tick = TICKS[tickOf(row.status)];
          const reason = reasonOf(row);
          return (
            <View key={row.id} style={styles.row}>
              <Ionicons name={tick.name} size={18} color={tick.color} />
              <View style={styles.rowText}>
                <Text style={styles.line}>{`${statusWords(row.status)} · ${when(latestTime(row))}`}</Text>
                <Muted>{row.recipient ?? WHATSAPP_WORDS.noNumber}</Muted>
                {reason ? <Muted style={row.status === 'FAILED' ? styles.failed : undefined}>{reason}</Muted> : null}
              </View>
            </View>
          );
        })
      )}
      {blocked && data.available ? <Muted>{blocked}</Muted> : null}
      {offer && typed ? (
        <Input
          label={WHATSAPP_WORDS.mobile}
          value={mobile}
          keyboardType="phone-pad"
          maxLength={20}
          placeholder={walkInPhone ?? ''}
          error={problem ?? undefined}
          onChangeText={(value) => {
            setMobile(value);
            setProblem(null);
          }}
        />
      ) : null}
      {offer ? (
        <Button
          label={sendLabel(data.history)}
          icon="logo-whatsapp"
          variant="secondary"
          loading={send.isPending}
          disabled={send.isPending || onItsWay(data.history)}
          onPress={() => void onSend()}
        />
      ) : null}
      {!walkIn && customerId && consent && consent.number && data.available && canChangeConsent ? (
        <View style={styles.consent}>
          <View style={styles.rowText}>
            <Text style={styles.line}>{WHATSAPP_WORDS.consent}</Text>
            <Muted>{WHATSAPP_WORDS.consentHint}</Muted>
          </View>
          <Switch
            value={consent.allowed}
            disabled={setConsent.isPending}
            accessibilityLabel={WHATSAPP_WORDS.consent}
            onValueChange={(allowed) => setConsent.mutate(allowed, { onError: (err) => setSaid({ text: describeError(err).message, isProblem: true }) })}
          />
        </View>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.sm },
  row: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  rowText: { flex: 1 },
  line: { fontSize: typography.size.base, color: colors.text },
  said: { fontSize: typography.size.base, lineHeight: 20, color: colors.text, marginBottom: spacing.sm },
  failed: { color: colors.danger },
  consent: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, marginTop: spacing.md, minHeight: 44 },
});
