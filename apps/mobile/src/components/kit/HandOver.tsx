import { StyleSheet, View } from 'react-native';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { Button } from '@/components/ui';
import { WhatsAppSend } from '@/components/WhatsAppSend';
import type { PaperHandle } from '@/hooks/use-paper';
import type { Paper } from '@/lib/kit/hand-over';
import { spacing } from '@/theme';

export type HandOverTo = {
  /** From `paperOf` (lib/kit/hand-over). Null: this person gets no paper of it, or nobody does. */
  paper: Paper | null;
  /** The ways of WhatsApp, for the kinds and states that the server sends (`whatsAppOf`). */
  whatsapp?: Parameters<typeof WhatsAppSend>[0] | null;
  /** Asked before it leaves the phone, such as while a bill has no number of the GST portal yet. False stops it. */
  before?: () => Promise<boolean>;
};

/** "Send or print": a document as a PDF, on paper, or on WhatsApp. The page keeps the PDF (hooks/use-paper), so that it is made once. */
export function HandOver({ title, to: { paper, whatsapp, before }, pdf, onClose }: { title: string; to: HandOverTo; pdf: PaperHandle; onClose: () => void }) {
  const goes = async (way: () => Promise<void>) => {
    if (!before || (await before())) await way();
  };
  const close = () => {
    pdf.forgetProblem();
    onClose();
  };
  return (
    <Sheet title="Send or print" subtitle={title} problem={pdf.problem ?? undefined} onClose={close} footer={<View style={styles.foot}><Button label="Close" variant="ghost" onPress={close} /></View>}>
      {paper ? (
        <View style={styles.ways}>
          <Button label="Print" icon="print-outline" variant="secondary" onPress={() => void goes(pdf.print)} loading={pdf.busy === 'print'} disabled={pdf.busy !== null} />
          <Button label="Share as PDF" icon="share-social-outline" variant="secondary" onPress={() => void goes(pdf.share)} loading={pdf.busy === 'share'} disabled={pdf.busy !== null} />
        </View>
      ) : whatsapp ? null : <SheetText>There is nothing to send or print here.</SheetText>}
      {whatsapp ? <WhatsAppSend {...whatsapp} before={whatsapp.before ?? before} /> : null}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%' },
  ways: { gap: spacing.xs },
});
