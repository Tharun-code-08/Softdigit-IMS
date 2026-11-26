import { toast } from 'sonner';

/**
 * Whether this workspace's plan includes downloading reports and lists (the API's
 * report_export feature: Pro and Plus, not the trial). AppLayout sets it from the
 * subscription; until then exports are allowed, and the API refuses the server-side
 * report downloads itself.
 */
let allowed = true;

export function setExportAllowed(value: boolean): void {
  allowed = value;
}

export function exportAllowed(): boolean {
  return allowed;
}

/**
 * Checks the plan before a download. Returns false, after telling the user why, when the
 * plan does not include exports.
 */
export function checkExportAllowed(): boolean {
  if (allowed) return true;
  toast.error('Downloading reports starts at the Pro plan', {
    id: 'export-not-in-plan',
    description: 'The trial shows every report on screen. Subscribe from Settings → Upgrade to download them.',
  });
  return false;
}
