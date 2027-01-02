import { useEffect, useState, type ReactNode } from 'react';
import { AccessibilityInfo, ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Action } from './MessageRow';
import { useTurnStage } from '@/hooks/use-assistant';
import { useBlockedByPhone } from '@/hooks/use-blocked-by-phone';
import { useServerCan } from '@/hooks/use-server-can';
import { LEAVE_HINT_MS, type Outgoing } from '@/lib/assistant-turn';
import { CHAT_WORDS, PAPER_WORDS } from '@/lib/assistant-words';
import { questionWords, stageWords } from '@/lib/chat-photos';
import { colors, spacing, typography } from '@/theme';

/** An instant answer is there before its steps are asked for. */
const STEPS_AFTER_MS = 2_000;

/** The time now, again every second. */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** Whether so much time has passed since the question was sent. */
function useIsDue(since: number, after: number): boolean {
  const [isDue, setDue] = useState(() => Date.now() - since >= after);
  useEffect(() => {
    if (isDue) return;
    const timer = setTimeout(() => setDue(true), Math.max(0, since + after - Date.now()));
    return () => clearTimeout(timer);
  }, [isDue, since, after]);
  return isDue;
}

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;

/**
 * An answer on its way. `since` is when the question was sent; without it the clock starts when this appears. `step`: what the server says it does, which
 * is read out once. `hint`: what stands below at once, in place of "You can leave" after a while.
 */
export function Working({ since, online, doing = CHAT_WORDS.working, step, hint, button }: { since?: number; online: boolean; doing?: string; step?: string; hint?: ReactNode; button?: ReactNode }) {
  const now = useNow();
  const [shownAt] = useState(() => Date.now());
  const waited = Math.max(0, now - (since ?? shownAt));
  useEffect(() => {
    if (step) AccessibilityInfo.announceForAccessibility(step);
  }, [step]);
  return (
    <View style={styles.box}>
      <View style={styles.line}>
        <View style={styles.said} accessible accessibilityRole="progressbar" accessibilityLabel={step ?? (doing === CHAT_WORDS.working ? CHAT_WORDS.workingLabel : doing)}>
          <ActivityIndicator color={colors.primary} />
          <Text style={styles.text}>{online ? `${doing} ${clock(Math.floor(waited / 1000))}` : CHAT_WORDS.noSignal}</Text>
        </View>
        {button}
      </View>
      {hint ?? (waited >= LEAVE_HINT_MS ? <Text style={styles.hint}>{CHAT_WORDS.mayLeave}</Text> : null)}
    </View>
  );
}

/** What stops a question: shown as on its way once it was tapped. */
export type Stopping = { isAsked: boolean; onStop: () => void };

/**
 * A typed question that is being answered, with the steps in words and the way to stop it. `clientKey`: null for one that was not asked on this phone, which has
 * neither. `waitsFor`: what is answered before it, said until it has a step of its own.
 */
export function Answering({ clientKey, since, online, stopping, waitsFor }: { clientKey: string | null; since?: number; online: boolean; stopping?: Stopping; waitsFor?: string }) {
  const canStop = useServerCan('stop-question');
  const [shownAt] = useState(() => Date.now());
  const isDue = useIsDue(since ?? shownAt, STEPS_AFTER_MS);
  const stage = useTurnStage(online && canStop && isDue ? clientKey : null);
  const button =
    canStop && clientKey !== null && stopping ? (
      <Action label={stopping.isAsked ? CHAT_WORDS.stopping : CHAT_WORDS.stop} accessibilityLabel={stopping.isAsked ? CHAT_WORDS.stopping : CHAT_WORDS.stopLabel} disabled={stopping.isAsked} onPress={stopping.onStop} />
    ) : undefined;
  const hint = waitsFor && !stage.data?.label ? <Text style={styles.hint} accessibilityLiveRegion="polite">{waitsFor}</Text> : undefined;
  return <Working since={since} online={online} doing={questionWords(stage.data)} step={stage.data?.label} hint={hint} button={button} />;
}

/** A paper that is being read. `clientKey`: null for one that did not go from this phone. The server tells in a notification when one of the app is done. */
export function ReadingPaper({ clientKey, since, online }: { clientKey: string | null; since?: number; online: boolean }) {
  const readsLater = useServerCan('paper-jobs');
  const tellsLater = readsLater && clientKey !== null;
  const isBlocked = useBlockedByPhone();
  const stage = useTurnStage(online ? clientKey : null);
  const doing = stageWords(stage.data);
  const hint = !tellsLater ? (
    <Text style={styles.hint}>{CHAT_WORDS.mayLeave}</Text>
  ) : isBlocked ? (
    <View style={styles.line}>
      <Text style={styles.hint}>{PAPER_WORDS.mayLeaveHere}</Text>
      <Action label={PAPER_WORDS.turnOn} onPress={() => router.push('/settings/notifications' as Href)} />
    </View>
  ) : (
    <Text style={styles.hint}>{PAPER_WORDS.mayLock}</Text>
  );
  return <Working since={since} online={online} doing={doing} step={stage.data ? doing : undefined} hint={hint} />;
}

function RateWait({ retryAt }: { retryAt: number }) {
  const now = useNow();
  return <Text style={styles.text}>{`Many requests from this network. Trying again in ${Math.max(0, Math.ceil((retryAt - now) / 1000))} s.`}</Text>;
}

/** Where the question on its way stands; a failed one offers Try again with the same key. `isPaperRead`: a paper of this person is being read, which it then waits for. */
export function OutgoingStatus({ outgoing, online, isPaperRead, stopping, onRetry }: { outgoing: Outgoing; online: boolean; isPaperRead: boolean; stopping: Stopping; onRetry?: () => void }) {
  if (outgoing.phase === 'failed') {
    return (
      <View style={styles.failed}>
        <Text style={styles.error} accessibilityRole="alert">
          {outgoing.error}
        </Text>
        {onRetry ? <Action label={CHAT_WORDS.tryAgain} onPress={onRetry} /> : null}
      </View>
    );
  }
  if (outgoing.phase === 'rate_limited' && outgoing.retryAt) return <RateWait retryAt={outgoing.retryAt} />;
  const waitsFor = outgoing.phase !== 'queued' ? undefined : isPaperRead ? CHAT_WORDS.paperFirst : CHAT_WORDS.otherFirst;
  return <Answering key={outgoing.clientKey} clientKey={outgoing.clientKey} since={outgoing.startedAt} online={online} stopping={stopping} waitsFor={waitsFor} />;
}

const styles = StyleSheet.create({
  box: { gap: spacing.xs, paddingVertical: spacing.xs },
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  said: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, flexShrink: 1 },
  text: { color: colors.muted, fontSize: typography.size.sm, flexShrink: 1 },
  hint: { color: colors.muted, fontSize: typography.size.xs, flexShrink: 1 },
  failed: { alignItems: 'flex-end', gap: spacing.xs },
  error: { color: colors.danger, fontSize: typography.size.sm, textAlign: 'right' },
});
