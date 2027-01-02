/**
 * Colour tokens. There is one palette, the light one: a phone in dark mode shows it too.
 *
 * Use tokens, not hex values, in screens: `primaryText` for coloured text on
 * the page, `onPrimary` for text on a filled primary surface, `dangerSolid`
 * for a filled danger button (its text is white).
 */
export const colors = {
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
  /** A short message that lies over the page: its ground, and the sign in it. Its text is `onPrimary`. */
  messageBg: '#0F172A',
  messageErrorBg: '#7F1D1D',
  messageSuccess: '#86EFAC',
  messageInfo: '#BFDBFE',
  messageError: '#FECACA',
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
};
