import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { FilterChips } from '@/components/FilterChips';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { blocksOf, contactText, NOTICE_WORDS, partsOf } from '@/lib/hr/notice-text';
import type { NoticeText } from '@/lib/hr/notice-types';
import { colors, spacing, typography } from '@/theme';

/** The languages of the notice, when it has two. */
export const HrNoticeLanguages = ({ isTamil, onChange }: { isTamil: boolean; onChange: (isTamil: boolean) => void }) => (
  <FilterChips value={isTamil ? 'ta' : 'en'} onChange={(next) => onChange(next === 'ta')} options={[{ value: 'en', label: 'English' }, { value: 'ta', label: 'Tamil' }]} />
);

/** What a person reads, in the language they choose. */
export function HrNoticePreview({ title, subtitle, notice, onClose }: { title: string; subtitle: string; notice: NoticeText; onClose: () => void }) {
  const [isTamil, setTamil] = useState(false);
  const { text, textTamil, bankText, bankTextTamil } = notice;
  return (
    <HrSheet title={title} subtitle={subtitle} onClose={onClose} footer={<Button label="Close" variant="secondary" size="sm" onPress={onClose} />}>
      {textTamil ? <HrNoticeLanguages isTamil={isTamil} onChange={setTamil} /> : null}
      <Written text={(isTamil && textTamil) || text} />
      <HrSection title="Bank account">
        <Written text={(isTamil && bankTextTamil) || bankText} />
        <HrText tone="muted">{NOTICE_WORDS.bankAnswer}</HrText>
      </HrSection>
      <HrSheetText>{contactText(notice)}</HrSheetText>
    </HrSheet>
  );
}

/** Text as the phone app of the staff shows it. A place that is still open stands out. */
function Written({ text }: { text: string }) {
  return (
    <View style={styles.written}>
      {blocksOf(text).map((block, index) => (
        <Text key={index} style={[styles.text, block.heading && styles.heading]} accessibilityRole={block.heading ? 'header' : undefined}>
          {partsOf(block.text).map((part, at) => <Text key={at} style={part.isOpen ? styles.open : undefined}>{part.text}</Text>)}
        </Text>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  written: { gap: spacing.sm },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  heading: { fontSize: typography.size.md, fontWeight: '700' },
  open: { color: colors.warning, backgroundColor: colors.warningLight },
});
