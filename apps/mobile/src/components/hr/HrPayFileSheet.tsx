import { useState } from 'react';
import { HrChoiceField } from '@/components/hr/HrFields';
import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import { useHrPayFile } from '@/hooks/use-hr-pay-file';
import { useHrWindow } from '@/hooks/use-hr-window';
import type { TableFormat } from '@/lib/hr/due-types';
import type { HrFileAsked } from '@/lib/hr/fetch-file';

const FORMATS = [{ value: 'xlsx', title: 'Excel' }, { value: 'csv', title: 'CSV' }] as const;

/** Before a list or a report about pay leaves the phone as a file: what is in it, what follows, and as which kind. The server asks for the code. */
export function HrPayFileSheet({ title, about, follows, asked, failed, onClose }: {
  title: string;
  about: string;
  follows: readonly string[];
  asked: (format: TableFormat) => HrFileAsked;
  /** Said when the server gave no reason. */
  failed: string;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<TableFormat>('xlsx');
  const { shareFile } = useHrPayFile();
  const { problem, sending, submit } = useHrWindow();

  const share = () =>
    submit({}, async () => {
      const why = await shareFile({ asked: asked(format), failed, needsPlan: true });
      if (why) return why;
      onClose();
    });

  return (
    <HrSheet
      title={title}
      subtitle={about}
      busy={sending}
      endIsNew={problem.window}
      onClose={onClose}
      footer={
        <>
          <Button label="Go back" variant="secondary" size="sm" disabled={sending} onPress={onClose} />
          <Button label="Share the file" icon="share-outline" size="sm" loading={sending} onPress={() => void share()} />
        </>
      }
    >
      {follows.map((text) => <HrSheetText key={text}>{text}</HrSheetText>)}
      <HrChoiceField<TableFormat> label="Save as" value={format} onChange={setFormat} choices={FORMATS} disabled={sending} />
      {problem.window ? <HrSheetText tone="problem">{problem.window}</HrSheetText> : null}
    </HrSheet>
  );
}
