import { saveCsv } from './export-list';
import { filterParams } from './hooks';
import type { LeadFilters } from './types';

/** The filtered list of leads as a file. */
export const exportLeads = (filters: LeadFilters): Promise<void> => saveCsv('/crm/leads/export', filterParams(filters), 'leads.csv', 'Could not export the leads');
