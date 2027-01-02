import { router, type Href } from 'expo-router';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, ListRow } from '@/components/ui';
import { useWaitingWork } from '@/hooks/use-waiting-work';
import { countedText, NOT_SENT_PAGE } from '@/lib/waiting-rules';

/** On the first page of an app: how much waits on this phone in the company that is open, and the way to see it. Nothing while nothing waits. */
export function NotSentYet() {
  const here = useWaitingWork()?.here ?? [];
  if (here.length === 0) return null;
  return (
    <ListGroup>
      <ListRow
        left={<IconCircle name="cloud-upload-outline" tone="warning" size={36} />}
        title={`${countedText(here)} not sent yet`}
        subtitle="Kept on this phone. See what waits, and why."
        onPress={() => router.push(NOT_SENT_PAGE as Href)}
      />
    </ListGroup>
  );
}
