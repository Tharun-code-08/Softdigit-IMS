import { HrSheet, HrSheetText } from '@/components/hr/HrSheet';
import { Button } from '@/components/ui';
import type { HrRefusal } from '@/hooks/use-hr-refusals';

/** Says why something that was sent without a window was not done. */
export function HrRefusalSheet({ refusal, onClose }: { refusal: HrRefusal; onClose: () => void }) {
  return (
    <HrSheet title="Look at this again" subtitle={refusal.about} onClose={onClose} footer={<Button label="Close" size="sm" onPress={onClose} />}>
      <HrSheetText tone="problem">{refusal.problem}</HrSheetText>
    </HrSheet>
  );
}
