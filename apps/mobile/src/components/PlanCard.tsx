import { StyleSheet, Text } from 'react-native';
import { Card, Muted, Subtitle, colors } from '@/components/ui';
import { useAssistantStatus, useAssistantUsage } from '@/hooks/use-assistant';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { usePlan } from '@/hooks/use-plan';
import { aiUsageWords, planFacts, toAiUsage } from '@/lib/plan-facts';
import { spacing, typography } from '@/theme';

/** The workspace's plan in words, and how much of the AI allowance is used. Nothing here buys anything. */
export function PlanCard() {
  const plan = usePlan();
  const assistantOff = usePhoneSwitchedOff('assistant');
  const status = useAssistantStatus();
  const usage = useAssistantUsage(!assistantOff && status.data?.available === true);
  const ai = toAiUsage(usage.data);
  if (!plan) return null;
  const facts = planFacts(plan);
  return (
    <>
      <Subtitle>Plan</Subtitle>
      <Card style={styles.card}>
        <Text style={styles.title}>{facts.title}</Text>
        {facts.lines.map((line) => (
          <Muted key={line}>{line}</Muted>
        ))}
        {ai ? <Muted>{aiUsageWords(ai)}</Muted> : null}
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing.xs },
  title: { color: colors.text, fontSize: typography.size.base, fontWeight: '600' },
});
