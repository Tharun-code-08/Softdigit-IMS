import * as path from 'node:path';
import express = require('express');

/** The upload folders that hold images the apps and PDFs show by URL. */
export const PUBLIC_UPLOAD_FOLDERS = new Set(['avatars', 'products', 'returns', 'shop-logo', 'company-logo']);

/**
 * Where uploaded images are served. `/uploads` is the address stored with each image;
 * `/api/v1/uploads` serves the same files for a deployment whose proxy only forwards
 * `/api/v1` to the API (the web app loads images from there).
 */
export const UPLOAD_URL_PREFIXES = ['/uploads', '/api/v1/uploads'] as const;

/**
 * Serves the public upload folders from `uploadDir`. Everything else in the upload
 * directory (tenant-<id>/: import source files, generated documents) is private and is
 * read through the API, never served here.
 */
export function publicUploadsRouter(uploadDir: string): express.Router {
  const router = express.Router();
  router.use((req, res, next) => {
    let relative: string;
    try {
      relative = path.posix.normalize(decodeURIComponent(req.path));
    } catch {
      res.status(400).end();
      return;
    }
    const folder = relative.split('/').filter(Boolean)[0];
    if (!folder || !PUBLIC_UPLOAD_FOLDERS.has(folder)) {
      res.status(404).end();
      return;
    }
    next();
  });
  router.use(
    express.static(uploadDir, {
      index: false,
      dotfiles: 'deny',
      // Registered before helmet, so set nosniff here: uploads are validated as
      // PNG/JPEG/WebP and must never be sniffed into an executable type.
      setHeaders: (res) => res.setHeader('X-Content-Type-Options', 'nosniff'),
    }),
  );
  return router;
}
