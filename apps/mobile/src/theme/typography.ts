/**
 * Type scale: page title 22, section heading 17, card title 15, body 14,
 * secondary 12-13, KPI numbers 26.
 */
export const typography = {
  size: {
    xs: 12,
    sm: 13,
    base: 14,
    md: 15,
    lg: 17,
    xl: 20,
    '2xl': 22,
    '3xl': 26,
  },
  weight: {
    normal: '400' as const,
    medium: '500' as const,
    semibold: '600' as const,
    bold: '700' as const,
  },
  lineHeight: {
    tight: 1.2,
    normal: 1.4,
    relaxed: 1.6,
  },
} as const;

/** Corner radii: badges 6, buttons and inputs 8, cards 12, dialogs and sheets 16. */
export const radius = {
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  full: 999,
} as const;
