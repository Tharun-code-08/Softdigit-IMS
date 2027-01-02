import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { Job } from '@/lib/apps/jobs';
import { haptics } from '@/lib/haptics';
import { colors, radius, spacing, typography } from '@/theme';

/** With larger text than this three names do not fit beside each other, and would break in the middle of a word. */
const LARGE_TEXT = 1.3;

/** A Home's main jobs, three to a row, or two with large text. Pass only the ones this person may do (`useJobs`). */
export function JobButtons({ jobs }: { jobs: readonly Job[] }) {
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  if (jobs.length === 0) return null;
  return (
    <View style={styles.grid}>
      {jobs.map((job) => (
        <Pressable
          key={job.id}
          onPress={() => {
            haptics.tap();
            router.push(job.route);
          }}
          style={({ pressed }) => [styles.job, isLarge && styles.wide, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={job.label}
          testID={`job-${job.id}`}
        >
          <Ionicons name={job.icon} size={22} color={colors.primaryText} />
          <Text style={styles.label}>{job.label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.lg },
  job: {
    flexBasis: '30%',
    flexGrow: 1,
    minHeight: 68,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  wide: { flexBasis: '45%' },
  pressed: { backgroundColor: colors.pressed },
  label: { fontSize: typography.size.xs, fontWeight: '600', color: colors.text, textAlign: 'center', paddingHorizontal: 2 },
});
