import { BadRequestException } from '@nestjs/common';
import type { MulterOptions } from '@nestjs/platform-express/multer/interfaces/multer-options.interface';
import { memoryStorage } from 'multer';
import { IMPORT_LIMITS } from '../../common/plans/plan-config';

/** The largest file any plan accepts; the plan's own limit is checked in the service. */
export const IMPORT_UPLOAD_HARD_LIMIT = Math.max(...Object.values(IMPORT_LIMITS).map((l) => l.maxFileBytes));

/**
 * In memory, never on disk: the bytes are checked (signature, zip directory)
 * before anything is stored. Only the extension is checked here; the MIME type
 * and content are checked against each other in file-inspection.
 */
export const importMulterOptions: MulterOptions = {
  storage: memoryStorage(),
  limits: { fileSize: IMPORT_UPLOAD_HARD_LIMIT, files: 1, fields: 10, fieldSize: 1024, parts: 12 },
  fileFilter: (_req, file, cb) => {
    if (!/\.(csv|xlsx|xls)$/i.test(file.originalname ?? '')) {
      cb(new BadRequestException({ code: 'UNSUPPORTED_FILE_TYPE', message: 'Upload a .csv, .xlsx or .xls file' }), false);
      return;
    }
    cb(null, true);
  },
};
