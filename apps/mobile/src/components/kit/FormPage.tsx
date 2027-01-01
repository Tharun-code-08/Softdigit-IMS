import type { ReactNode } from 'react';
import { ScrollView, StyleSheet } from 'react-native';
import { BroughtBack } from '@/components/kit/BroughtBack';
import { MarkedSpots, useFirstMark } from '@/components/kit/MarkedSpots';
import { Screen } from '@/components/ui';
import { spacing } from '@/theme';

/**
 * What a page or a window needs to know of a form, whichever hook it is from: hooks/use-create-form, hooks/use-edit-form, or
 * that of HR, which keeps nothing on the phone.
 */
export type KitForm = {
  values: object;
  /** Counts up each time the first marked field is to be shown. */
  looks?: number;
  /** A draft was brought back. */
  broughtBack?: { savedAt: number; discard: () => void } | null;
};

/**
 * The page of a form. `foot` stays in reach above the keyboard, with what is wrong right over the button: SaveFooter for
 * something new, EditFooter for a change. After a refusal the first field that is marked comes into view.
 */
export function FormPage({ form, foot, hidesKeyboard = false, aboveTabBar, children }: {
  form: KitForm;
  foot: ReactNode;
  /** The page stands above a tab bar, which keeps clear of the navigation bar already. */
  aboveTabBar?: boolean;
  /** Scrolling puts the keyboard away: for a long form with a search in it. */
  hidesKeyboard?: boolean;
  children: ReactNode;
}) {
  const { scroll, inner, spots } = useFirstMark(form.looks);
  return (
    // A window over the form can take the keyboard with it: looked at again each time the form is drawn with other values.
    <Screen resetKey={form.values} footer={foot} aboveTabBar={aboveTabBar}>
      <ScrollView ref={scroll} innerViewRef={inner} contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled" keyboardDismissMode={hidesKeyboard ? 'on-drag' : 'none'}>
        {form.broughtBack ? <BroughtBack {...form.broughtBack} /> : null}
        <MarkedSpots value={spots}>{children}</MarkedSpots>
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({ page: { paddingBottom: spacing.xl } });
