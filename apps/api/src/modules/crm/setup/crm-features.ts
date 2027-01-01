import { ForbiddenException } from '@nestjs/common';
import type { CrmSetup } from './crm-setup.schema';

/** What of the CRM can be switched off for a company. Leads, follow-ups and conversion are the CRM itself. */
export const FEATURE_NAME = {
  import: 'Importing leads',
  export: 'Exporting leads',
  dashboard: 'The CRM dashboard and reports',
  quotations: 'Quotations from a lead',
  comments: 'Comments and files on leads',
  assistant: 'Leads in the AI assistant',
  inbox: 'WhatsApp inbox',
  email: 'Email in the inbox',
  forms: 'Lead forms',
  hooks: 'Leads from other systems',
  googleLeads: 'Leads from Google Ads forms',
  metaLeads: 'Leads from Facebook and Instagram forms',
  marketplaces: 'Leads from IndiaMART, TradeIndia and JustDial',
  aiScore: 'AI scoring of leads',
  aiChat: 'AI answering new enquiries',
  deals: 'Deals and sales stages',
  automations: 'Automations',
  reportBuilder: 'The report builder',
  campaigns: 'WhatsApp campaigns',
  care: 'After the sale',
  insights: 'Estimates from past sales',
  meetings: 'Meetings',
  booking: 'The booking page',
  loyalty: 'Points and birthdays',
  visits: 'Visits at customers',
  serviceDesk: 'The service desk',
  articles: 'Help articles for staff',
  leadCampaigns: 'Campaigns to open leads',
  emailCampaigns: 'Offers by email',
  automationEmails: 'Emails in automations and series',
  series: 'Series that staff start',
  siteChat: 'The chat box for your website',
} as const;
export type CrmFeatureKey = keyof typeof FEATURE_NAME;

/** Refuses what SoftDigit switched off in the setup. Hiding it on a page is not a rule. */
export function assertFeature(setup: Pick<CrmSetup, 'features'>, feature: CrmFeatureKey): void {
  if (!setup.features[feature]) throw new ForbiddenException({ code: 'CRM_FEATURE_OFF', message: `${FEATURE_NAME[feature]}: this is switched off in your CRM`, feature });
}
