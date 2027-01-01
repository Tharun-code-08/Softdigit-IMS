import './bufferPolyfill';
import { toDataURL } from 'bwip-js/react-native';

/**
 * Generate a base64 PNG image for a barcode or QR code.
 * @param text The data to encode.
 * @param format Either 'code128' or 'qrcode'.
 * @returns A data URL string (e.g., "data:image/png;base64,...")
 */
export const generateBarcode = async (
  text: string,
  format: 'code128' | 'qrcode' = 'code128'
): Promise<string> => {
  const result = await toDataURL(
    format === 'qrcode'
      ? // A square code holds no readable text. A camera needs four of its small squares clear round it: a square is
        // 2 units wide and padding is counted in units (both are multiplied by `scale`), so 8.
        { bcid: format, text, scale: 3, padding: 8 }
      : { bcid: format, text, scale: 3, height: 10, includetext: true, textxalign: 'center' },
  );
  return result.uri;
};
