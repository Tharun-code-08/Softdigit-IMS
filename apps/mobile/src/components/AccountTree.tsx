import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { TreeNode } from '@/lib/report-rules';
import { colors, spacing, typography } from '@/theme';

/**
 * A report section's account groups (mobile 2.2, N2): each group opens to show what is inside it,
 * down to the accounts. The account's own ledger stays on the website (approved choice 2).
 */
export function AccountTree({ nodes, money }: { nodes: TreeNode[]; money: (v: string) => string }) {
  return (
    <View>
      {nodes.map((node) => (
        <Node key={node.row.accountId} node={node} money={money} level={0} />
      ))}
    </View>
  );
}

function Node({ node, money, level }: { node: TreeNode; money: (v: string) => string; level: number }) {
  const [open, setOpen] = useState(false);
  const expandable = node.children.length > 0;
  return (
    <>
      <Pressable
        onPress={expandable ? () => setOpen(!open) : undefined}
        style={[styles.row, { paddingLeft: spacing.sm + level * spacing.base }]}
        accessibilityRole={expandable ? 'button' : 'text'}
        accessibilityState={expandable ? { expanded: open } : undefined}
        accessibilityLabel={`${node.row.name}, ${money(node.amount)}`}
      >
        {expandable ? <Ionicons name={open ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.muted} /> : <View style={styles.spacer} />}
        <Text style={[styles.name, node.row.isGroup && styles.group]} numberOfLines={2}>{node.row.name}</Text>
        <Text style={[styles.amount, node.row.isGroup && styles.group]}>{money(node.amount)}</Text>
      </Pressable>
      {open ? node.children.map((child) => <Node key={child.row.accountId} node={child} money={money} level={level + 1} />) : null}
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 44, paddingRight: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  spacer: { width: 16 },
  name: { flex: 1, color: colors.text, fontSize: typography.size.sm },
  amount: { color: colors.text, fontSize: typography.size.sm },
  group: { fontWeight: '600' },
});
