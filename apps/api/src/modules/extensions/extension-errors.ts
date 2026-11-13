import { HttpException, HttpStatus } from '@nestjs/common';
import type { CompatibilityCheck, ManifestIssue, ManifestWarning } from './manifest/extension-manifest.validator';

/** A manifest that failed validation: every problem, where it is, and the compatibility checks. */
export class ExtensionValidationException extends HttpException {
  constructor(
    message: string,
    readonly errors: ManifestIssue[],
    readonly compatibility: CompatibilityCheck[] = [],
    readonly warnings: ManifestWarning[] = [],
  ) {
    super({ message, code: 'EXTENSION_INVALID', details: { errors, warnings, compatibility } }, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}

/** A lifecycle operation that the extension's current state does not allow. */
export class ExtensionStateException extends HttpException {
  constructor(message: string, code = 'EXTENSION_STATE_CONFLICT', details?: unknown) {
    super({ message, code, ...(details === undefined ? {} : { details }) }, HttpStatus.CONFLICT);
  }
}

/** The extension, or something it needs (a module, the release), is not available to this request. */
export class ExtensionUnavailableException extends HttpException {
  constructor(message: string) {
    super({ message, code: 'EXTENSION_UNAVAILABLE' }, HttpStatus.FORBIDDEN);
  }
}

/** Record values that do not fit the entity's declared fields. */
export class ExtensionRecordInvalidException extends HttpException {
  constructor(details: { path: string; message: string }[]) {
    super({ message: 'Invalid record', code: 'EXTENSION_RECORD_INVALID', details }, HttpStatus.UNPROCESSABLE_ENTITY);
  }
}
