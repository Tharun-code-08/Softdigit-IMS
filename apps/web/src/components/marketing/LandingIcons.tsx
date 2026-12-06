/**
 * Line icons drawn for the landing page. The app's own icon set reuses a few
 * shapes under many names (a rupee draws as a dollar, a QR code as a grid), which
 * is fine in menus but reads wrong at the size the landing page shows them.
 */

const PATHS = {
  rupee: 'M6 4h12 M6 9h12 M9 4c5.5 0 5.5 9 0 9H7l7.5 8',
  qr: 'M4 4h6v6H4z M14 4h6v6h-6z M4 14h6v6H4z M14 14h2.5v2.5H14z M17.5 17.5H20V20h-2.5z M14 19.5h1.5 M19.5 14v1.5',
  cloud: 'M7 18.5h10a4 4 0 0 0 .6-7.95A6 6 0 0 0 6.2 9.6 4.5 4.5 0 0 0 7 18.5z M12 16.5v-5 M9.8 13.7 12 11.5l2.2 2.2',
  barcode: 'M3 7V4h3 M18 4h3v3 M21 17v3h-3 M6 20H3v-3 M7 8v8 M10 8v8 M12.5 8v8 M15 8v8 M17 8v8',
  cart: 'M3 4h2l2.4 11h10.2L20 8H6.2 M9.5 20.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2 M17 20.5a1 1 0 1 0 0-2 1 1 0 0 0 0 2',
  bag: 'M5 8h14l-1.2 12.5H6.2z M9 10V7a3 3 0 0 1 6 0v3',
  store: 'M4 10.5V20h16v-9.5 M3 10.5 5 4h14l2 6.5a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0 M10 20v-5h4v5',
  sheet: 'M5 3h14v18H5z M5 9h14 M5 15h14 M11 9v12',
  book: 'M5 5.5A2.5 2.5 0 0 1 7.5 3H19v15H7.5A2.5 2.5 0 0 0 5 20.5z M5 20.5V5.5 M9 7.5h6',
  card: 'M3 6h18v12H3z M3 10h18 M7 14.5h4',
  clipboard: 'M9 3.5h6v3H9z M7 5H5v16h14V5h-2 M8.5 11.5h7 M8.5 15.5h4.5',
  boxIn: 'M4 9l8-4 8 4v9l-8 4-8-4z M4 9l8 4 8-4 M12 13v9 M12 2v5 M10 5l2 2 2-2',
  chart: 'M4 20h16 M7 16.5v-5 M12 16.5V7 M17 16.5V10',
  warehouse: 'M3 21V9l9-5 9 5v12 M7 21v-8h10v8 M7 17h10',
  receipt: 'M6 3h12v18l-2-1.5-2 1.5-2-1.5-2 1.5-2-1.5L6 21z M9 8h6 M9 12h6 M9 16h3',
  phone: 'M7.5 2.5h9a1.5 1.5 0 0 1 1.5 1.5v16a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 6 20V4a1.5 1.5 0 0 1 1.5-1.5z M11 18.5h2',
  bell: 'M6 16.5V11a6 6 0 0 1 12 0v5.5l1.5 2h-15z M10 20.5a2 2 0 0 0 4 0',
  users: 'M9 11a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7z M2.5 20a6.5 6.5 0 0 1 13 0 M16 4.3a3.5 3.5 0 0 1 0 6.4 M18 14a6.5 6.5 0 0 1 3.5 6',
} as const;

export type GlyphName = keyof typeof PATHS;

export function Glyph({ name, className }: { name: GlyphName; className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" className={className} aria-hidden>
      <path d={PATHS[name]} />
    </svg>
  );
}
