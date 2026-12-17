/**
 * Resolve a server-relative upload path (e.g. /uploads/products/x.webp) to a URL the
 * browser can load. Images under /uploads/ are loaded through /api/v1/uploads/, which
 * the API also serves: a deployment that forwards only /api/v1 to the API (the live
 * site does) would answer /uploads/ with the web app instead of the image. With
 * VITE_API_URL set the image is read from the API's own address.
 */
export function uploadAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^(https?:|data:|blob:)/i.test(path)) return path;
  const configured = import.meta.env.VITE_API_URL?.trim().replace(/\/$/, '') ?? '';
  const throughApi = path.startsWith('/uploads/') ? `/api/v1${path}` : path;
  return `${configured}${throughApi}`;
}
