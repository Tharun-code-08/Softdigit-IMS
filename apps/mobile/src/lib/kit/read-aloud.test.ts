import { describe, expect, it } from 'vitest';
import { appFiles, countBy, grown } from './source-files';
import { silentPictures, withoutName, withoutRole, withoutWords } from './source-rules';

/**
 * What a screen reader needs to read a page aloud. The numbers are those of today and may only become less: whoever changes a page
 * lowers its line, and takes it out at 0. New pages have none.
 */
/** Something to tap without `accessibilityRole`. */
const ROLES: Record<string, number> = {
  'app/(auth)/two-step': 8,
  'app/barcode-print': 1,
  'components/assistant/PhotoSheet': 1,
  'components/ErrorBoundary': 1,
  'components/SignOutSheet': 1,
};
/** A field or a switch without `label` or `accessibilityLabel`. */
const NAMES: Record<string, number> = {
  'app/barcode-print': 2,
  'components/assistant/ProductMatch': 1,
  'components/CustomerPicker': 1,
  'components/ProductPicker': 1,
  'components/SerialPicker': 1,
  'components/SupplierPicker': 1,
};
/** A picture without `accessibilityLabel`, and not marked as one to leave out (`accessible={false}`). */
const PICTURES: Record<string, number> = {
  'app/barcode-print': 2,
  'components/assistant/PhotoSheet': 1,
  'components/assistant/ReadingPhotos': 1,
  'components/ProductImage': 1,
  'components/ProductPhotoCard': 1,
};
/** The switch in YesNoField is left out by the reader, as the row around it is the switch. */
const HIDDEN = ['src/components/kit/Fields.tsx'];

const files = appFiles();

describe('what a screen reader says', () => {
  it('is found, or the numbers would say nothing', () => {
    expect(files.length).toBeGreaterThan(900);
    const tap = (given: string, inside = '<Ionicons name="close" />') => `return <Pressable onPress={() => go()} ${given}>${inside}</Pressable>;`;
    expect([tap('style={styles.a}'), tap('accessibilityRole="button"'), tap('{...rest}'), 'useRef<Pressable>(null)'].map(withoutRole)).toEqual([1, 0, 0, 0]);
    expect([tap(''), tap('accessibilityLabel="Close"'), tap('', '<Ionicons name="add" /><Text>Add</Text>'), tap('', '<Ionicons name="add" />{words}')].map(withoutWords)).toEqual([1, 0, 0, 0]);
    expect(['<TextInput placeholder="Search" />', '<Input placeholder="0.00" />', '<Input label="Amount" placeholder="0.00" />', '<Switch value={isOn} accessibilityLabel="On" />'].map(withoutName)).toEqual([1, 1, 0, 0]);
    expect(['<Image source={{ uri }} />', '<Image source={{ uri }} accessible={false} />'].map(silentPictures)).toEqual([1, 0]);
  });

  it('something to tap says what it is', () => expect(grown(countBy(files, withoutRole), ROLES)).toEqual([]));
  it('an icon that can be tapped has a name', () => expect(grown(countBy(files, withoutWords), {})).toEqual([]));
  it('a field or a switch has a name', () => expect(grown(countBy(files.filter((file) => !HIDDEN.includes(file)), withoutName), NAMES)).toEqual([]));
  it('a picture has a name or is left out', () => expect(grown(countBy(files, silentPictures), PICTURES)).toEqual([]));
});
