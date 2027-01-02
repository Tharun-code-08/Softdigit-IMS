import { useState } from 'react';
import { showToast } from '@/components/Toast';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { deliver, holdFile, letGoOfFiles, mayGoNow, postComment, usePickedFile, type PickFrom } from '@/hooks/use-record-comments';
import { useSaveOnce } from '@/hooks/use-save-once';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { commentRequest, PAPER_BILL, type Attached, type CommentRequest, type RecordComment } from '@/lib/comments';
import { stageOf } from '@/lib/kit/kept-form';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import type { RecordRef } from '@/lib/kit/record-kind';
import { newSaveKey } from '@/lib/save-key';

/** The photo of a paper bill goes as a comment of its own, at once after it was taken. `paper`: the one that is not saved yet, such as after a refusal. */
export function usePaperBill(record: RecordRef) {
  const screenOpen = useScreenOpen();
  const { pick, isPicking, problem } = usePickedFile();
  const [paper, setPaper] = useState<Attached | null>(null);
  const [isAsking, setAsking] = useState(false);
  const save = useSaveOnce<CommentRequest, RecordComment>({
    form: `paper-bill:${record.id}`,
    // The refusal stands over the button.
    quiet: true,
    send: (request, key) => postComment(record, request, key),
    onSaved: (end) => {
      setPaper(null);
      // Nobody waits for the upload: the line of the file says how it stands. It is added once the photo is there.
      void deliver(record, end.via === 'send' ? end.result.id : end.id, end.via === 'send' ? end.result : null, screenOpen)
        .then((isThere) => (isThere ? showToast('Paper bill added') : undefined));
      save.again();
    },
  });

  function giveUp(): void {
    letGoOfFiles([...(paper ? [paper] : []), ...(save.unknown?.body.files ?? [])]);
    setPaper(null);
  }
  const question = leaveQuestion({ isTyped: paper !== null, stage: stageOf(save.phase), keepsDraft: false, keepsSent: true });
  useLeaveGuard(question, async () => {
    const goes = await askToLeave(question, () => undefined);
    if (goes) giveUp();
    return goes;
  });

  async function send(file: Attached): Promise<void> {
    if (isAsking) return;
    setAsking(true);
    const goes = await mayGoNow([file.size]);
    setAsking(false);
    if (!goes) return;
    // A new key for each photo: under the one before the server would answer with the first.
    save.adoptKey(newSaveKey());
    await save.submit(commentRequest({ body: PAPER_BILL, files: [file] }));
  }
  async function add(from: PickFrom): Promise<void> {
    const picked = await pick(from, 'paper-bill');
    if (!picked) return;
    const file = { key: newSaveKey(), name: picked.name, size: picked.size };
    holdFile(file.key, picked);
    setPaper(file);
    await send(file);
  }

  return { paper, save, add, send, giveUp, problem, isPicking, isBusy: isPicking || isAsking || save.busy || !save.ready };
}
