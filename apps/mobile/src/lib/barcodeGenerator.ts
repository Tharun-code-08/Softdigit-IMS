import './bufferPolyfill';
import { toDataURL } from 'bwip-js/react-native';

/** `code128` takes any text. The three of the shops take only a number of their length with a right check digit, and throw at any other (`symbolOf`, lib/labelSheet). */
export type BarcodeFormat = 'code128' | 'qrcode' | 'ean13' | 'ean8' | 'upca';

/**
 * Generate a base64 PNG image for a barcode or QR code.
 * @param text The data to encode.
 * @returns A data URL string (e.g., "data:image/png;base64,...")
 */
export const generateBarcode = async (text: string, format: BarcodeFormat = 'code128'): Promise<string> => {
  const result = await toDataURL(
    format === 'qrcode'
      ? // A square code holds no readable text. A camera needs four of its small squares clear round it: a square is
        // 2 units wide and padding is counted in units (both are multiplied by `scale`), so 8.
        { bcid: format, text, scale: 3, padding: 8 }
      : // The digits of an EAN stand in groups below its bars, which is not to be changed.
        { bcid: format, text, scale: 3, height: 10, includetext: true, ...(format === 'code128' ? { textxalign: 'center' as const } : {}) },
  );
  return result.uri;
};
