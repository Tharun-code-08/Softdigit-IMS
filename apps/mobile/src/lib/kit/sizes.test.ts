import { describe, expect, it } from 'vitest';
import { appFiles, countBy, grown } from './source-files';
import { cutTexts, lowToTap, smallTexts, typedSizes } from './source-rules';

/** How large things are. The numbers are those of today and may only become less, as in read-aloud.test.ts. */
/** What is smaller than 12 for a reason. */
const SMALL: Record<string, number> = {
  // The small picture of a label, as it will be printed.
  'app/barcode-print': 3,
  // The box that takes the code lies unseen over the six that show it.
  'components/CodeInput': 1,
};
/** A size of text that is typed by hand, in place of `typography.size`. */
const TYPED: Record<string, number> = {
  'app/(auth)/code': 4,
  'app/(auth)/create-account': 6,
  'app/(auth)/email-code': 3,
  'app/(auth)/forgot-password': 1,
  'app/(auth)/google-link': 2,
  'app/(auth)/google-signup': 2,
  'app/(auth)/sign-in': 6,
  'app/(auth)/two-step': 5,
  'app/barcode-print': 2,
  'app/choose-workspace': 3,
  'app/invite': 3,
  'app/pos': 1,
  'app/settings': 4,
  'app/step-up': 2,
  'app/welcome/about': 2,
  'app/welcome/plan': 2,
  'components/AccountDeletion': 1,
  'components/AppBar': 1,
  'components/charts': 5,
  'components/CodeInput': 1,
  'components/DateField': 3,
  'components/EntryLines': 1,
  'components/GoogleButton': 1,
  'components/hr/HrOneTimeCodeSheet': 1,
  'components/hr/HrPeople': 1,
  'components/HrOnlyScreen': 1,
  'components/LineHeader': 2,
  'components/LockScreen': 1,
  'components/QuantityStepper': 2,
  'components/ReadOnlyBanner': 1,
  'components/SelectField': 2,
  'components/Toast': 2,
  'components/TrialByNumber': 2,
};
/** Something to tap whose styles make it lower than 48, with its `hitSlop`. */
const LOW: Record<string, number> = {
  'app/(auth)/code': 2,
  'app/(auth)/create-account': 4,
  'app/(auth)/email-code': 1,
  'app/(auth)/two-step': 9,
  'app/assistant': 3,
  'app/barcode-print': 2,
  'app/support': 3,
  'app/welcome/about': 1,
  'app/welcome/plan': 1,
  'components/AccountTree': 1,
  'components/assistant/PhotoSheet': 1,
  'components/FieldInput': 1,
  'components/HomeSearch': 1,
  'components/hr/HrPaymentItem': 1,
  'components/kit/Steppers': 1,
  'components/PartyAdds': 1,
  'components/SerialLineButton': 1,
  'components/SerialPicker': 1,
};
/** A text that stays on one line for a reason. */
const ONE_LINE: Record<string, number> = {
  // The small picture of a label, as it will be printed.
  'app/barcode-print': 1,
  // The code that was read last, over the picture of the camera.
  'components/BarcodeScanner': 1,
  // The bar of the tabs has one height.
  'components/TabLabel': 1,
};
/** The others, which large text cuts off. */
const CUT: Record<string, number> = {
  'app/(tabs)/index': 2,
  'components/AppBar': 2,
  'components/charts': 1,
  'components/DateField': 1,
  'components/SelectField': 1,
  'components/ui': 1,
};

const files = appFiles();

describe('how large things are', () => {
  it('is found, or the numbers would say nothing', () => {
    const styles = 'const BESIDE = { top: 8, bottom: 8 };\nconst styles = StyleSheet.create({\n  low: { flexDirection: "row", minHeight: 32 },\n  high: { height: 48 },\n});';
    const tap = (given: string) => `<Pressable onPress={() => go()} ${given} />;\n${styles}`;
    expect([tap('style={styles.low}'), tap('style={({ pressed }) => [styles.high, pressed && styles.low]} hitSlop={spacing.xs}')].map(lowToTap)).toEqual([1, 1]);
    expect([tap('style={styles.high}'), tap('style={styles.low} hitSlop={BESIDE}'), tap('style={styles.low} hitSlop={8}'), tap('style={styles.low} hitSlop={{ top: 4, bottom: 12 }}'), tap('')].map(lowToTap)).toEqual([0, 0, 0, 0, 0]);
    expect([smallTexts('{ fontSize: 11 } { fontSize: 12 } // fontSize: 9'), typedSizes('{ fontSize: 11 } { fontSize: 12 } { fontSize: typography.size.xs }')]).toEqual([1, 1]);
    expect(['<Text numberOfLines={1}>{name}</Text>', '<Text numberOfLines={1} adjustsFontSizeToFit>{amount}</Text>', '<Text numberOfLines={2}>{name}</Text>'].map(cutTexts)).toEqual([1, 0, 0]);
  });

  it('no text is smaller than 12', () => expect(grown(countBy(files, smallTexts), SMALL)).toEqual([]));
  it('sizes of text come from the theme', () => expect(grown(countBy(files, typedSizes), TYPED)).toEqual([]));
  it('what can be tapped is 48 high', () => expect(grown(countBy(files, lowToTap), LOW)).toEqual([]));
  it('a text goes on in the next line', () => {
    const most = { ...CUT };
    for (const [line, many] of Object.entries(ONE_LINE)) most[line] = (most[line] ?? 0) + many;
    expect(grown(countBy(files, cutTexts), most)).toEqual([]);
  });
});
