import { useId } from 'react';
import { useIsFocused } from 'expo-router';
import { usePreventScreenCapture } from 'expo-screen-capture';
import { Statuses } from '@/components/kit/Parts';
import { Badge } from '@/components/ui';
import { statusOf, type StatusName } from '@/lib/hr/status-words';

/** The parts of a page of HR are those of the whole app. Below is what only HR has. */
export { Buttons as HrButtons, Item as HrItem, Locked as HrLocked, NotUpToDate as HrNotUpToDate, Section as HrSection, Words as HrText } from '@/components/kit/Parts';

/** How a day, a check-in or a request stands. */
export const HrStatus = ({ status }: { status: StatusName }) => <Badge {...statusOf(status)} />;

export const HrStatuses = ({ statuses }: { statuses: readonly StatusName[] }) => <Statuses statuses={statuses.map(statusOf)} />;

/** On a page with pay, bank details or photos of the staff: no screenshot of it, whatever the app lock does. Only while it is in front, as a page stays there under the next one. */
export const HrNoScreenshots = () => (useIsFocused() ? <NoCapture /> : null);

function NoCapture() {
  // A name for each page: one that closes does not open the others.
  usePreventScreenCapture(useId());
  return null;
}
