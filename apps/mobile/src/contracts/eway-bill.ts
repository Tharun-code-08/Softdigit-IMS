/** The e-way bills that end soon, or have ended, for the Home (hooks/use-eway-lapsing). */
import { moment, one, text, z, type Answer } from './shape';

/** At most five of each. */
const bills = z.array(z.object({ id: text, shopId: text, validUpto: z.nullable(moment) }));

/** `ewayBills` is null where they are switched off. */
export const lapsing = one('eway.lapsing', 'GET', '/compliance/summary', z.object({ ewayBills: z.nullable(z.object({ expiringIn24h: z.number(), lapsed: z.number(), expiring: bills, lapsedList: bills })) }));

export type LapsingAnswer = Answer<typeof lapsing>;
