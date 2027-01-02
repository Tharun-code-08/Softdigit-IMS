import { describe, expect, it, vi } from 'vitest';

vi.mock('react-native', () => ({ Appearance: { getColorScheme: () => 'light' } }));

import { colors } from '@/theme/colors';
import { appFiles, countBy, grown } from './source-files';
import { contrast, ownColours, solidRedTexts } from './source-rules';

type Name = keyof typeof colors;
/** A colour, and what it lies on. */
type Pair = readonly [Name, readonly Name[]];
const GROUNDS: readonly Name[] = ['card', 'bg', 'pressed'];
/** Every text on the grounds of a page, and on those that are its own. */
const TEXTS: readonly Pair[] = [
  ['text', [...GROUNDS, 'infoLight', 'warningLight', 'dangerLight', 'successLight', 'primaryLight']],
  ['textSecondary', GROUNDS],
  ['muted', [...GROUNDS, 'primaryLight', 'warningLight', 'dangerLight', 'successLight']],
  ['primaryText', [...GROUNDS, 'primaryLight', 'infoLight', 'warningLight']],
  ['danger', [...GROUNDS, 'dangerLight']],
  ['success', [...GROUNDS, 'successLight']],
  ['warning', [...GROUNDS, 'warningLight']],
  ['info', [...GROUNDS, 'infoLight']],
  ['onPrimary', ['primary', 'dangerSolid', 'hero']],
];
const LINES: readonly Pair[] = [
  ['fieldBorder', ['card', 'bg']],
  ['primary', ['card', 'bg']],
  ['danger', ['card', 'bg']],
  ...(['chart1', 'chart2', 'chart3', 'chart4', 'chart5', 'chart6'] as const).map((chart): Pair => [chart, ['card']]),
];
const tooClose = (pairs: readonly Pair[], least: number) =>
  pairs.flatMap(([one, others]) => others.map((other) => ({ other, is: contrast(colors[one], colors[other]) })).filter(({ is }) => is < least).map(({ other, is }) => `${one} on ${other}: ${is.toFixed(2)}, and it has to be ${least}`));

/** Colours that are no part of the look of the app. */
const NOT_THE_LOOK: Record<string, string> = {
  'src/components/BarcodeScanner.tsx': 'Lies over the picture of the camera',
  'src/lib/labelSheet.ts': 'Printed',
  'src/lib/hr/away-print.ts': 'Printed',
  'app/(app)/barcode-print/index.tsx': 'The white paper of a label',
  'src/components/two-step/AppSetup.tsx': 'The white ground that a camera needs around a QR code',
  'src/components/hr/HrOneTimeCodeSheet.tsx': 'The white ground that a camera needs around a QR code',
};
/** A colour that is written outside of the theme. The numbers are those of today and may only become less, as in read-aloud.test.ts. */
const OWN: Record<string, number> = {
  'components/AppLogo': 1,
  'components/OfflineBanner': 3,
  'components/OrderToReceiveSheet': 1,
  'components/ProductImage': 7,
  'components/ReadOnlyBanner': 4,
  'components/SerialPicker': 1,
  'components/TestBadge': 2,
  'components/Toast': 11,
};
/** `dangerSolid` as the colour of a text: it is that of a filled button, and `danger` is for text. */
const SOLID: Record<string, number> = {
  'app/choose-workspace': 1,
  'components/SignOutSheet': 1,
};

const files = appFiles().filter((file) => !file.startsWith('src/theme/') && !(file in NOT_THE_LOOK));

describe('the colours of the theme', () => {
  it('are measured as the rules for the web do it', () => {
    expect([contrast('#000000', '#FFFFFF'), contrast('#FFFFFF', '#FFFFFF')]).toEqual([21, 1]);
    expect(contrast('#767676', '#FFFFFF').toFixed(2)).toBe('4.54');
  });

  it('can be read: a text stands out by 4.5', () => expect(tooClose(TEXTS, 4.5)).toEqual([]));
  it('can be seen: the edge of a field and the parts of a chart stand out by 3', () => expect(tooClose(LINES, 3)).toEqual([]));
});

describe('the colours of the pages', () => {
  it('are found, or the numbers would say nothing', () => {
    expect(ownColours(`color: '#fff', backgroundColor: 'rgba(0,0,0,0.4)' // #b45309, and the plan #1172`)).toBe(2);
    expect(ownColours(`href: '#top', color: colors.text, number: '#\${count}'`)).toBe(0);
    expect(solidRedTexts('{ color: colors.dangerSolid } { backgroundColor: colors.dangerSolid }')).toBe(1);
  });

  it('come from the theme', () => expect(grown(countBy(files, ownColours), OWN)).toEqual([]));
  it('have the red of a button only there', () => expect(grown(countBy(files, solidRedTexts), SOLID)).toEqual([]));
});
