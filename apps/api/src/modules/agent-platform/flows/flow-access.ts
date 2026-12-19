import type { ConfigService } from '@nestjs/config';

/**
 * Which workspaces are offered the WhatsApp forms. WHATSAPP_FLOWS_COMPANY_IDS is a comma-separated list of company ids, for
 * trying the forms on a server that other workspaces use: with it set, only those are offered a form and everyone else is
 * asked in chat as before. Unset or empty: every workspace.
 */
export function flowsOpenTo(config: Pick<ConfigService, 'get'>, companyId: string): boolean {
  const listed = (config.get<string>('WHATSAPP_FLOWS_COMPANY_IDS') ?? '').split(',').map((id) => id.trim()).filter(Boolean);
  return listed.length === 0 || listed.includes(companyId);
}
