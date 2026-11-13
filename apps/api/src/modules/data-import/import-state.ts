import { ConflictException } from '@nestjs/common';
import { ImportStatus } from '@prisma/client';

/**
 * The import lifecycle. Every status change goes through `assertTransition`,
 * and the database update that makes it is conditional on the current status,
 * so two requests (or a request and a worker) cannot both win a transition.
 */
const TRANSITIONS: Record<ImportStatus, readonly ImportStatus[]> = {
  DRAFT: [ImportStatus.UPLOADED, ImportStatus.CANCELLED],
  UPLOADED: [ImportStatus.MAPPING_REQUIRED, ImportStatus.CANCELLED],
  MAPPING_REQUIRED: [ImportStatus.MAPPING_REQUIRED, ImportStatus.VALIDATING, ImportStatus.CANCELLED],
  VALIDATING: [ImportStatus.READY_TO_IMPORT, ImportStatus.VALIDATION_FAILED, ImportStatus.MAPPING_REQUIRED, ImportStatus.CANCELLED, ImportStatus.FAILED],
  VALIDATION_FAILED: [ImportStatus.MAPPING_REQUIRED, ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.CANCELLED],
  READY_TO_IMPORT: [ImportStatus.MAPPING_REQUIRED, ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.CANCELLED],
  IMPORTING: [ImportStatus.COMPLETED, ImportStatus.COMPLETED_WITH_WARNINGS, ImportStatus.FAILED],
  COMPLETED: [ImportStatus.ROLLBACK_PENDING],
  COMPLETED_WITH_WARNINGS: [ImportStatus.ROLLBACK_PENDING],
  // A failed commit left nothing behind; it can be validated and confirmed again.
  FAILED: [ImportStatus.VALIDATING, ImportStatus.IMPORTING, ImportStatus.CANCELLED],
  ROLLBACK_PENDING: [ImportStatus.ROLLED_BACK, ImportStatus.COMPLETED, ImportStatus.COMPLETED_WITH_WARNINGS],
  ROLLED_BACK: [],
  CANCELLED: [],
};

export const TERMINAL_STATUSES: readonly ImportStatus[] = [
  ImportStatus.COMPLETED,
  ImportStatus.COMPLETED_WITH_WARNINGS,
  ImportStatus.ROLLED_BACK,
  ImportStatus.CANCELLED,
];

/** Statuses that hold a slot against the concurrent-import limit. */
export const ACTIVE_STATUSES: readonly ImportStatus[] = [
  ImportStatus.DRAFT,
  ImportStatus.UPLOADED,
  ImportStatus.MAPPING_REQUIRED,
  ImportStatus.VALIDATING,
  ImportStatus.VALIDATION_FAILED,
  ImportStatus.READY_TO_IMPORT,
  ImportStatus.IMPORTING,
  ImportStatus.ROLLBACK_PENDING,
  ImportStatus.FAILED,
];

/** Statuses from which the user may still cancel: anything before the commit starts. */
export const CANCELLABLE_STATUSES: readonly ImportStatus[] = [
  ImportStatus.DRAFT,
  ImportStatus.UPLOADED,
  ImportStatus.MAPPING_REQUIRED,
  ImportStatus.VALIDATING,
  ImportStatus.VALIDATION_FAILED,
  ImportStatus.READY_TO_IMPORT,
  ImportStatus.FAILED,
];

export const COMPLETED_STATUSES: readonly ImportStatus[] = [ImportStatus.COMPLETED, ImportStatus.COMPLETED_WITH_WARNINGS];

export function canTransition(from: ImportStatus, to: ImportStatus): boolean {
  return TRANSITIONS[from].includes(to);
}

export function assertTransition(from: ImportStatus, to: ImportStatus): void {
  if (!canTransition(from, to)) {
    throw new ConflictException({
      code: 'IMPORT_INVALID_STATE',
      message: `This import is ${from.toLowerCase().replace(/_/g, ' ')} and cannot move to ${to.toLowerCase().replace(/_/g, ' ')}`,
      details: { from, to },
    });
  }
}
