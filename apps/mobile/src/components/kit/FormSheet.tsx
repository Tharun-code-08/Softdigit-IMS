import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import type { KitForm } from '@/components/kit/FormPage';
import { Sheet } from '@/components/kit/Sheet';

/**
 * The window of a form, over the page it was opened from. It asks before what is typed is lost, and stays while something is
 * being sent. The component that calls the form's hook and shows this is there only while the window is open, so that the next
 * one starts anew.
 */
export function FormSheet({ title, subtitle, form, foot, isRow = false, endIsNew, problem, onClose, children }: {
  title: string;
  subtitle?: string;
  form: KitForm & { sending: boolean; close: (onClose: () => void) => Promise<void> };
  foot: ReactNode;
  /** The foot is small buttons beside each other. Else it has the whole width, such as SaveFooter. */
  isRow?: boolean;
  /** What came to stand below the fields, such as what a change would take: it scrolls into view. */
  endIsNew?: boolean | string;
  /** Why it was refused, above the foot, where that does not say it itself. */
  problem?: string;
  onClose: () => void;
  children: ReactNode;
}) {
  return (
    <Sheet title={title} subtitle={subtitle} busy={form.sending} endIsNew={endIsNew} looks={form.looks} problem={problem} onClose={() => void form.close(onClose)} footer={isRow ? foot : <View style={styles.wide}>{foot}</View>}>
      {children}
    </Sheet>
  );
}

const styles = StyleSheet.create({ wide: { flexGrow: 1, flexShrink: 1, flexBasis: '100%' } });
