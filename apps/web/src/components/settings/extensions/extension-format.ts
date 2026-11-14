import type { ExtensionStatus } from '@/api/extensions';
import { getRegionalFormat } from '@/lib/regional-format';

/** A timestamp in the company's regional format. */
export function formatWhen(value: string | null | undefined): string {
  if (!value) return '—';
  const { locale, timeZone } = getRegionalFormat();
  try {
    return new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(new Date(value));
  } catch {
    return new Date(value).toLocaleString();
  }
}

export const STATUS_LABEL: Record<ExtensionStatus, string> = {
  INSTALLED: 'Installed',
  ENABLED: 'Enabled',
  DISABLED: 'Disabled',
  UNINSTALLED: 'Uninstalled',
};

export const STATUS_VARIANT: Record<ExtensionStatus, 'success' | 'info' | 'secondary' | 'outline'> = {
  ENABLED: 'success',
  INSTALLED: 'info',
  DISABLED: 'secondary',
  UNINSTALLED: 'outline',
};

export const OPERATION_LABEL: Record<string, string> = {
  INSTALL: 'Install',
  ENABLE: 'Enable',
  DISABLE: 'Disable',
  UPGRADE: 'Upgrade',
  ROLLBACK: 'Rollback',
  UNINSTALL: 'Uninstall',
};
