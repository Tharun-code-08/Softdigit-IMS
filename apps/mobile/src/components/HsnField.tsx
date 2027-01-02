import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TextField } from '@/components/kit/Fields';
import { ProblemText } from '@/components/ProblemText';
import { Button, Muted } from '@/components/ui';
import { useHsnSearch } from '@/hooks/use-catalogue';
import { isHsn } from '@/lib/product-form';
import { colors, radius, spacing, typography } from '@/theme';

/** The server searches for nothing shorter. */
const LEAST_LETTERS = 3;
const MOST_HITS = 8;

/** The HSN code of a product, typed or found by its name. `usual`: the code that most products of its category have. */
export function HsnField({ value, onChange, error, disabled = false, isRequired, name, usual }: {
  value: string;
  onChange: (code: string) => void;
  error?: string;
  disabled?: boolean;
  isRequired: boolean;
  /** The name of the product. */
  name: string;
  usual: { code: string; category: string } | null;
}) {
  const [search, setSearch] = useState('');
  const hits = useHsnSearch(search);
  const typed = value.trim();
  const wanted = typed.length >= LEAST_LETTERS ? typed : name.trim();
  const found = (hits.data ?? []).filter(({ code }) => isHsn(code)).slice(0, MOST_HITS);
  return (
    <View style={styles.field}>
      <TextField
        label={isRequired ? 'HSN code *' : 'HSN code (optional)'}
        value={value}
        onChange={onChange}
        error={error}
        disabled={disabled}
        keyboardType="number-pad"
        placeholder="4, 6 or 8 digits"
        maxLength={8}
        hint={/^\d{4}$/.test(typed) ? 'E-invoices need the 6- or 8-digit code.' : undefined}
      />
      {disabled ? null : (
        <>
          {usual && !typed ? <Button label={`Use ${usual.code}, as usual for ${usual.category}`} variant="ghost" size="sm" onPress={() => onChange(usual.code)} /> : null}
          {wanted.length >= LEAST_LETTERS ? <Button label="Find the HSN code" icon="search-outline" variant="ghost" size="sm" onPress={() => setSearch(wanted)} /> : null}
        </>
      )}
      {search && !disabled ? (
        <View accessibilityLiveRegion="polite">
          {hits.isFetching ? <Muted>Searching…</Muted> : null}
          {hits.isError ? <ProblemText>The HSN search did not answer. Type the code.</ProblemText> : null}
          {hits.data && found.length === 0 ? <Muted>No code found for that. Type it.</Muted> : null}
          {found.map(({ code, description }) => (
            <Pressable
              key={code}
              style={({ pressed }) => [styles.hit, pressed && styles.pressed]}
              accessibilityRole="button"
              accessibilityLabel={`Use ${code}, ${description}`}
              onPress={() => {
                onChange(code);
                setSearch('');
              }}
            >
              <Text style={styles.code}>{code}</Text>
              <Muted>{description}</Muted>
            </Pressable>
          ))}
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  field: { marginBottom: spacing.sm },
  hit: { minHeight: 48, justifyContent: 'center', paddingVertical: spacing.sm, borderRadius: radius.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  pressed: { backgroundColor: colors.pressed },
  code: { fontSize: typography.size.base, color: colors.text, fontWeight: '600' },
});
