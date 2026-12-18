/** Issue types the goods issue form offers (the web's, Usage first: it is the everyday case). Kept here, free of the services, so a form's JSON can list them. */
export const GOODS_ISSUE_TYPES = ['Usage', 'Sales Order', 'Production', 'Maintenance', 'Transfer', 'Damage', 'Others'] as const;

/**
 * The standard reason for the everyday "Usage" goods issue, as the web fills it in: what it is and the date and time it was
 * entered ("Usage of the stock on 18/12/2026 and 10:15 PM"). Worked out in the business's own time (India), not the server's.
 */
export function usageReason(at: Date = new Date()): string {
  const date = at.toLocaleDateString('en-GB', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Kolkata' });
  const time = at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true, timeZone: 'Asia/Kolkata' });
  return `Usage of the stock on ${date} and ${time}`;
}
