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
  'app/pos': 1,
};
/** Something to tap whose styles make it lower than 48, with its `hitSlop`. */
const LOW: Record<string, number> = {};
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
const CUT: Record<string, number> = {};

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
