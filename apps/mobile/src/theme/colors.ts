import { Appearance } from 'react-native';

/**
 * Colour tokens. The palette follows the phone's light/dark setting when the
 * app starts: screens build their StyleSheets from these values at load time,
 * so a theme change while the app is open applies on the next launch.
 *
 * Use tokens, not hex values, in screens: `primaryText` for coloured text on
 * the page, `onPrimary` for text on a filled primary surface, `dangerSolid`
 * for a filled danger button (its text stays white in both themes).
 */
const light = {
  primary: '#4338CA', // brand indigo
  primaryDark: '#3730A3',
  primaryLight: '#EEF2FF',
  primaryText: '#4338CA',
  onPrimary: '#FFFFFF',
  bg: '#F8FAFC',
  card: '#FFFFFF',
  cardAlt: '#F8FAFC',
  pressed: '#F1F5F9',
  text: '#0F172A',
  textSecondary: '#334155',
  muted: '#5B6B82',
  /** Cards, and the lines between things. */
  border: '#E2E8F0',
  /** The edge of a field, a chip or a box to tick, which is all that shows where it is. */
  fieldBorder: '#7C8BA1',
  borderLight: '#F1F5F9',
  /** Text and icons. Never `dangerSolid` for those: on a red or a grey ground it is too light. */
  danger: '#B91C1C',
  dangerSolid: '#DC2626',
  dangerLight: '#FDECEC',
  success: '#14702F',
  successLight: '#DCF5E5',
  warning: '#B45309',
  warningLight: '#FEF2D6',
  info: '#1D4ED8',
  infoLight: '#DFE9FD',
  overlay: 'rgba(15, 23, 42, 0.5)',
  shadow: '#0F172A',
  /** The blue of the logo and of the icon on the phone. */
  brand: '#2D2BB8',
  /** Deep brand surface for highlight cards. */
  hero: '#1E1B4B',
  /** Warm accent for highlighted figures and chart series. */
  accent: '#F5A524',
  accentLight: '#FEF3DC',
  chart1: '#4338CA',
  chart2: '#8B89F5',
  chart3: '#C2700A',
  chart4: '#0D9488',
  chart5: '#EC4899',
  chart6: '#0284C7',
} as const;

type Palette = { readonly [K in keyof typeof light]: string };

const dark: Palette = {
  primary: '#818CF8',
  primaryDark: '#6366F1',
  primaryLight: '#1E2550',
  primaryText: '#A5B4FC',
  onPrimary: '#0B1220',
  bg: '#0B1220',
  card: '#111B2E',
  cardAlt: '#16223A',
  pressed: '#1A2742',
  text: '#E5E7EB',
  textSecondary: '#CBD5E1',
  muted: '#94A3B8',
  border: '#25334A',
  fieldBorder: '#64748B',
  borderLight: '#1A2740',
  danger: '#F87171',
  dangerSolid: '#DC2626',
  dangerLight: '#3B1A20',
  success: '#4ADE80',
  successLight: '#15301F',
  warning: '#FBBF24',
  warningLight: '#3A2C10',
  info: '#60A5FA',
  infoLight: '#142A4B',
  overlay: 'rgba(0, 0, 0, 0.6)',
  shadow: '#000000',
  brand: '#A5B4FC',
  hero: '#22206B',
  accent: '#FBBF24',
  accentLight: '#3A2E12',
  chart1: '#818CF8',
  chart2: '#A7A5FF',
  chart3: '#FBBF24',
  chart4: '#2DD4BF',
  chart5: '#F472B6',
  chart6: '#7DD3FC',
};

export const isDark = Appearance.getColorScheme() === 'dark';

export const colors: Palette = isDark ? dark : light;
