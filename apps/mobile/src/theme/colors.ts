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
  primary: '#2D2BB8', // brand indigo (app icon)
  primaryDark: '#23219A',
  primaryLight: '#ECECFB',
  primaryText: '#2D2BB8',
  onPrimary: '#FFFFFF',
  bg: '#F4F5F9',
  card: '#FFFFFF',
  cardAlt: '#F8F9FC',
  pressed: '#EEF0F6',
  text: '#0F172A',
  textSecondary: '#334155',
  muted: '#64748B',
  border: '#E3E6EE',
  borderLight: '#EFF1F6',
  danger: '#DC2626',
  dangerSolid: '#DC2626',
  dangerLight: '#FDECEC',
  success: '#15803D',
  successLight: '#DCF5E5',
  warning: '#B45309',
  warningLight: '#FEF2D6',
  info: '#1D4ED8',
  infoLight: '#DFE9FD',
  overlay: 'rgba(15, 23, 42, 0.5)',
  shadow: '#0F172A',
} as const;

type Palette = { readonly [K in keyof typeof light]: string };

const dark: Palette = {
  primary: '#6461EC',
  primaryDark: '#4F4CD9',
  primaryLight: '#24234F',
  primaryText: '#A7A5FF',
  onPrimary: '#FFFFFF',
  bg: '#0B1020',
  card: '#151B2E',
  cardAlt: '#1A2137',
  pressed: '#20283F',
  text: '#E8ECF4',
  textSecondary: '#C3CAD8',
  muted: '#8F99AE',
  border: '#272F46',
  borderLight: '#1F263B',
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
};

export const isDark = Appearance.getColorScheme() === 'dark';

export const colors: Palette = isDark ? dark : light;
