import { useEffect, useState } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Action } from './MessageRow';
import { usePhotoStage } from '@/hooks/use-assistant';
import { LEAVE_HINT_MS, type Outgoing } from '@/lib/assistant-turn';
import { stageWords } from '@/lib/chat-photos';
import { colors, spacing, typography } from '@/theme';

/** The time now, again every second. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/** An answer on its way. `since` is when the question was sent; without it the clock starts when this appears. */
export function Working({ since, online, doing = 'Working…' }: { since?: number; online: boolean; doing?: string }) {
  const now = useNow();
  const [shownAt] = useState(() => Date.now());
  const waited = Math.max(0, now - (since ?? shownAt));
  return (
    <View style={styles.box}>
      <View style={styles.line} accessible accessibilityRole="progressbar" accessibilityLabel="Working on your question">
        <ActivityIndicator color={colors.primary} />
        <Text style={styles.text}>{online ? `${doing} ${clock(Math.floor(waited / 1000))}` : 'Waiting for a connection…'}</Text>
      </View>
      {waited >= LEAVE_HINT_MS ? <Text style={styles.hint}>You can leave. The answer will be saved here.</Text> : null}
    </View>
  );
}

function RateWait({ retryAt }: { retryAt: number }) {
  const now = useNow();
  return <Text style={styles.text}>{`Many requests from this network. Trying again in ${Math.max(0, Math.ceil((retryAt - now) / 1000))} s.`}</Text>;
}

/** Photos on their way, with how far the reading has got. */
function Reading({ outgoing, online }: { outgoing: Outgoing; online: boolean }) {
  const stage = usePhotoStage(online ? outgoing.clientKey : null);
  return <Working since={outgoing.startedAt} online={online} doing={stageWords(stage.data)} />;
}

/** Where the question on its way stands; a failed one offers Try again with the same key. */
export function OutgoingStatus({ outgoing, online, onRetry }: { outgoing: Outgoing; online: boolean; onRetry?: () => void }) {
  if (outgoing.phase === 'failed') {
    return (
      <View style={styles.failed}>
        <Text style={styles.error} accessibilityRole="alert">
          {outgoing.error}
        </Text>
        {onRetry ? <Action label="Try again" onPress={onRetry} /> : null}
      </View>
    );
  }
  if (outgoing.phase === 'rate_limited' && outgoing.retryAt) return <RateWait retryAt={outgoing.retryAt} />;
  if (outgoing.photos) return <Reading outgoing={outgoing} online={online} />;
  return <Working since={outgoing.startedAt} online={online} />;
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs, paddingVertical: spacing.xs },
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  text: { color: colors.muted, fontSize: typography.size.sm },
  hint: { color: colors.muted, fontSize: typography.size.xs },
  failed: { alignItems: 'flex-end', gap: spacing.xs },
  error: { color: colors.danger, fontSize: typography.size.sm, textAlign: 'right' },
});
