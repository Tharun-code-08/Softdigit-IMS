import type { ColorValue } from 'react-native';

/**
 * A tab bar tint as an icon colour. Icons take a colour string, while React Native's ColorValue (0.88) also allows
 * null and processed (numeric) colours; the app's tints are always theme strings, so anything else falls back to the
 * icon's default.
 */
export function iconColor(color: ColorValue | null | undefined): string | undefined {
  return typeof color === 'string' ? color : undefined;
}
