import { getApiOrigin } from '@/api/client';

/**
 * Resolve a server-relative upload path (/uploads/...) to an absolute URL, as the website does: read
 * through /api/v1, as a server may forward only that to the API.
 */
export function uploadAssetUrl(path: string | null | undefined): string | null {
  if (!path) return null;
  if (/^https?:\/\//i.test(path)) return path;
  return `${getApiOrigin()}${path.startsWith('/uploads/') ? `/api/v1${path}` : path}`;
}
