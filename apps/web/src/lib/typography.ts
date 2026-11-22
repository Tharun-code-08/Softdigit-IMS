/**
 * The app's font stacks, for the few places CSS variables cannot reach: SVG
 * `fontFamily` attributes and the HTML written into print windows. Keep in step
 * with `--font-sans` / `--font-mono` in index.css.
 *
 * SF Pro is Apple's system font: Apple devices use it through -apple-system /
 * BlinkMacSystemFont, other devices use it when it is installed, else the closest
 * native font (Segoe UI on Windows, Roboto on Android), else sans-serif.
 */
export const FONT_SANS = "'SF Pro', -apple-system, BlinkMacSystemFont, 'SF Pro Display', 'SF Pro Text', 'Segoe UI', Roboto, sans-serif";

/** SF Mono for codes, SKUs, numbers in tables and other technical data. */
export const FONT_MONO = "'SF Mono', SFMono-Regular, ui-monospace, Menlo, Monaco, Consolas, monospace";
