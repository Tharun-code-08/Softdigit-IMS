import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import type { Job } from '@/lib/apps/jobs';
import { haptics } from '@/lib/haptics';
import { colors, radius, spacing, typography } from '@/theme';

/** A Home's main jobs, three to a row. Pass only the ones this person may do (`useJobs`). */
export function JobButtons({ jobs }: { jobs: readonly Job[] }) {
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
          style={({ pressed }) => [styles.job, pressed && styles.pressed]}
          accessibilityRole="button"
          accessibilityLabel={job.label}
          testID={`job-${job.id}`}
        >
          <Ionicons name={job.icon} size={22} color={colors.primaryText} />
          <Text style={styles.label} numberOfLines={2}>
            {job.label}
          </Text>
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
  pressed: { backgroundColor: colors.pressed },
  label: { fontSize: typography.size.xs, fontWeight: '600', color: colors.text, textAlign: 'center', paddingHorizontal: 2 },
});
