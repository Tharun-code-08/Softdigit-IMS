import { useState } from 'react';
import { DayField } from '@/components/kit/Fields';
import { Sheet } from '@/components/kit/Sheet';
import { Button } from '@/components/ui';
import { isBackwards, type DayRange } from '@/lib/day-range';

/** Which days a list shows, from one to another. Nothing is asked before "Show" is pressed. */
export function DaysFilterSheet({ title, range, onShow, onClose }: {
  /** "Filter the bills" */
  title: string;
  range: DayRange;
  /** An empty range shows every day. */
  onShow: (range: DayRange) => void;
  onClose: () => void;
}) {
  const [from, setFrom] = useState(range.from ?? '');
  const [to, setTo] = useState(range.to ?? '');
  const isWrong = isBackwards({ from, to });

  function show(shown: DayRange) {
    onShow(shown);
    onClose();
  }

  return (
    <Sheet
      title={title}
      onClose={onClose}
      footer={
        <>
          <Button label="Clear" variant="ghost" size="sm" fullWidth={false} accessibilityLabel="Clear the filter" onPress={() => show({})} />
          <Button label="Go back" variant="secondary" size="sm" fullWidth={false} onPress={onClose} />
          <Button label="Show" size="sm" fullWidth={false} disabled={isWrong} onPress={() => show({ from: from || undefined, to: to || undefined })} />
        </>
      }
    >
      <DayField label="From" value={from} onChange={setFrom} max={to || undefined} isOptional />
      <DayField label="To" value={to} onChange={setTo} min={from || undefined} isOptional error={isWrong ? 'This day is before the first one.' : undefined} />
    </Sheet>
  );
}
