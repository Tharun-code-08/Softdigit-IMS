import { View } from 'react-native';
import { FileLine, PickButtons, PickedLine } from '@/components/CommentFiles';
import { Section, Words } from '@/components/kit/Parts';
import { RefusalText } from '@/components/RefusalText';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { Button } from '@/components/ui';
import { usePaperBill } from '@/hooks/use-paper-bill';
import type { RecordComments } from '@/hooks/use-record-comments';
import { paperBillOf } from '@/lib/comments';

/** The photo of the supplier's paper, on the page of the bill. It is a comment with its file, so it also stands in the thread below, and on the website. */
export function PaperBill({ comments }: { comments: RecordComments }) {
  const { record, query, thread, isReadOnly } = comments;
  const { paper, save, add, send, giveUp, problem, isBusy } = usePaperBill(record);
  const bill = paperBillOf(thread);
  return (
    <Section title="Paper bill">
      {bill ? <FileLine comments={comments} comment={bill.comment} file={bill.file} /> : query.data ? <Words tone="muted">No photo yet.</Words> : null}
      {isReadOnly ? null : save.unknown ? (
        <UnknownSavePanel save={save} what="photo" onStartOver={giveUp} />
      ) : paper ? (
        <>
          <PickedLine name={paper.name} size={paper.size} disabled={isBusy} onTakeOut={giveUp} />
          <RefusalText refusal={save.refusal} />
          <Button label="Add to the bill" size="sm" loading={save.busy} disabled={isBusy} onPress={() => void send(paper)} />
        </>
      ) : (
        <>
          <PickButtons photo="Photograph the bill" disabled={isBusy} onPick={(from) => void add(from)} />
          {problem ? <View accessibilityRole="alert"><Words>{problem}</Words></View> : null}
        </>
      )}
    </Section>
  );
}
