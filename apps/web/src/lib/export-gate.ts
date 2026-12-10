import { toast } from 'sonner';
import type { PricingVersion } from '@/lib/plans';

/**
 * Whether this workspace's plan includes downloading reports and lists (the API's
 * report_export feature: Pro and Plus, not the trial). AppLayout sets it from the
 * subscription; until then exports are allowed, and the API refuses the server-side
 * report downloads itself.
 */
let allowed = true;
let version: PricingVersion = 'legacy';

/** `pricing` is the workspace's plans: the message names them, so the 2027 plans do not read "Pro". */
export function setExportAllowed(value: boolean, pricing: PricingVersion = 'legacy'): void {
  allowed = value;
  version = pricing;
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
  if (version === '2027') {
    // Under the 2027 plans the trial downloads too: the only plan that cannot is one that has ended.
    toast.error('Downloading reports needs an active plan', {
      id: 'export-not-in-plan',
      description: 'Your trial or plan has ended. Subscribe or renew from Settings → Upgrade to download reports.',
    });
    return false;
  }
  toast.error('Downloading reports starts at the Pro plan', {
    id: 'export-not-in-plan',
    description: 'The trial shows every report on screen. Subscribe from Settings → Upgrade to download them.',
  });
  return false;
}
