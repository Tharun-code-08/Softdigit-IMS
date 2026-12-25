import type { PermissionPolicy, PermissionRequest } from './types';

/*
  Fictional people from the Figma file, for the one page that has no server yet. Nothing here is real, and nothing here
  ships: `HrApp` loads it in development only.
*/
export const TODAY = '2026-12-23';
export const COMPANY = 'Meenakshi Textiles';

export const requests = (): PermissionRequest[] => ([
  ['PM-2026-00094', 'Arun Kumar', '2026-12-30', '16:00', '17:30', 'waiting'],
  ['PM-2026-00093', 'Anitha Joseph', '2026-12-23', '10:00', '11:00', 'approved'],
  ['PM-2026-00092', 'Priya Raman', '2026-12-22', '15:00', '16:00', 'approved'],
] as const).map(([id, name, date, from, to, status]) => ({ id, name, date, from, to, status }));

export const permissionPolicy = (): PermissionPolicy => ({ hoursPerMonth: '4', whenOver: 'leave' });
