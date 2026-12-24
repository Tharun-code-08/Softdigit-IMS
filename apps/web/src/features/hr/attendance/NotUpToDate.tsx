import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button } from '../ui/basics';
import { timeOn } from './clock';

type Reading = { isRefetchError: boolean; error: unknown; dataUpdatedAt: number; refetch: () => unknown };

/** What is on the screen stays when a new reading fails, so the page says since when it is old. */
export function NotUpToDate({ query }: { query: Reading }) {
  if (!query.isRefetchError) return null;
  return (
    <Banner
      tone="warning"
      title={`Not up to date since ${timeOn(companyToday(), new Date(query.dataUpdatedAt).toISOString())}`}
      message={getApiErrorMessage(query.error, 'Check the connection, then try again.')}
      action={<Button look="secondary" size="small" onClick={() => void query.refetch()}>Try again</Button>}
    />
  );
}
