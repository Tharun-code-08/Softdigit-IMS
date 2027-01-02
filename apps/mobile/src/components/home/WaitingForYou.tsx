import { useApprovalsLook } from '@/components/ApprovalsWaiting';
import { HomeRows } from '@/components/home/HomeRows';
import { Muted } from '@/components/ui';
import { useEwayLapsing } from '@/hooks/use-eway-lapsing';
import { useHrWaitingOnHome } from '@/hooks/use-hr-waiting';
import { useWaitingWork } from '@/hooks/use-waiting-work';
import { WAITING_WORDS } from '@/lib/home-words';
import { allOf, waitingOf, type Count, type HomeRow, type Waiting } from '@/lib/home/blocks';
import { countedText, NOT_SENT_PAGE } from '@/lib/waiting-rules';
import { spacing } from '@/theme';

/** `others`: whether something waits in the rest of the Home. Left out: that is not known, or Home has nothing to say about it. */
type Props = { others?: Waiting };

/**
 * "Waiting for you" on the Home of Inventory: approvals, HR, e-way bills that end, and what this phone has not sent. That nothing waits is said only when all of it is known.
 * `seesHr`: this person answers what waits there.
 */
export const WaitingForYou = ({ seesHr, ...props }: Props & { seesHr: boolean }) => (seesHr ? <WithHr {...props} /> : <Rows {...props} hr={0} />);

const WithHr = (props: Props) => <Rows {...props} hr={useHrWaitingOnHome()} />;

function Rows({ others = 'unknown', hr }: Props & { hr: Count }) {
  const { waiting: approvals, isKnown } = useApprovalsLook();
  const lapsing = useEwayLapsing();
  const unsent = useWaitingWork();
  const here = unsent?.here ?? [];
  const rows: HomeRow[] = [
    ...(approvals ? [{ id: 'approvals', icon: 'checkmark-done-outline', tone: 'warning', title: approvals.label, route: '/approvals' } as const] : []),
    ...(hr ? [{ id: 'hr', icon: 'people-outline', tone: 'warning', title: WAITING_WORDS.hr(hr), about: WAITING_WORDS.hrAbout, route: '/hr/approvals' } as const] : []),
    ...(lapsing ? [{ id: 'eway-bills', icon: 'car-outline', tone: 'danger', title: lapsing.text, route: lapsing.route } as const] : []),
    ...(here.length > 0 ? [{ id: 'not-sent', icon: 'cloud-upload-outline', tone: 'warning', title: WAITING_WORDS.notSent(countedText(here)), about: WAITING_WORDS.notSentAbout, route: NOT_SENT_PAGE } as const] : []),
  ];
  if (rows.length > 0) return <HomeRows title={WAITING_WORDS.title} rows={rows} />;
  const all = allOf([others, isKnown ? 'none' : 'unknown', waitingOf(hr), lapsing === null ? 'none' : 'unknown', unsent?.isWhole ? 'none' : 'unknown']);
  return all === 'none' ? <Muted style={{ marginBottom: spacing.base }}>{WAITING_WORDS.nothing}</Muted> : null;
}
