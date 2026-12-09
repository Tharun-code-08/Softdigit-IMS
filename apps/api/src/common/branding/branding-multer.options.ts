import { BadRequestException } from '@nestjs/common';
import { memoryStorage } from 'multer';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';

const ALLOWED_MIME = new Set(['image/png', 'image/jpeg', 'image/webp']);
/** Logos are shrunk to 512 px when stored, so a phone photo up to 5 MB is accepted (the page says the same). */
export const BRANDING_MAX_BYTES = 5 * 1024 * 1024;
const MAX_BYTES = BRANDING_MAX_BYTES;

export const brandingMulterOptions: MulterOptions = {
  storage: memoryStorage(),
  limits: {
    fileSize: MAX_BYTES,
    files: 1,
  },
  fileFilter: (_req, file, cb) => {
    if (!ALLOWED_MIME.has(file.mimetype)) {
      cb(new BadRequestException('Logo must be a PNG, JPEG, or WebP image'), false);
      return;
    }
    cb(null, true);
  },
};
