import { useEffect, useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { CompanyFields } from '@/components/CompanyFields';
import { DayField, TextField } from '@/components/kit/Fields';
import { Sheet, SheetText } from '@/components/kit/Sheet';
import { RefusalText } from '@/components/RefusalText';
import { Button } from '@/components/ui';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import type { InvoiceFrom, MakeInvoice } from '@/hooks/use-invoice-from';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useTyped } from '@/hooks/use-typed';
import { companyProblems, ownBody, refusalFor } from '@/lib/company-fields';
import { billExtras, extrasProblems, noExtras, type BillExtrasForm } from '@/lib/documents/bill-form';
import { fieldLabel, isAsked, isShown } from '@/lib/documents/standard-fields';
import { companyToday } from '@/lib/kit/clock';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { marksOf } from '@/lib/kit/marks';
import { spacing } from '@/theme';

const MARKS = { names: { customFields: 'own' }, fields: ['dueDate', 'remarks'], groups: ['own'] };

/**
 * What the company asks for on every bill, before one is made of an order or a delivery. It is saved by the page below
 * (`useMakeInvoice`), so that an answer that got lost is looked up there too, and it is there while that one `isAsking`.
 */
export function InvoiceFieldsSheet({ title, text, from, invoice }: { title: string; text: string; from: InvoiceFrom; invoice: MakeInvoice }) {
  const { company, save, make, stopAsking } = invoice;
  const form = useTyped<BillExtrasForm>(noExtras);
  const { own } = form.values;
  const isHeld = save.unknown !== null;
  const isSending = save.busy && !isHeld;
  const question = leaveQuestion({ isTyped: form.isChanged, stage: isHeld ? 'unknown' : isSending ? 'sending' : 'open', keepsDraft: false, keepsSent: true });
  useLeaveGuard(question, () => askToLeave(question, () => undefined));

  const { refusal: refused } = save;
  const refusal = useMemo(() => refused && refusalFor(refused, company), [refused, company]);
  const { mark } = form;
  // Also the refusal that has opened this window, and once more when the settings that are read anew after it have a field more.
  useEffect(() => {
    if (refusal) mark(marksOf(refusal.fields, MARKS).marks);
  }, [refusal, mark]);
  const disabled = save.locked;
  function typeIn(more: Partial<BillExtrasForm>) {
    save.clearRefusal();
    form.set(more);
  }

  async function confirm() {
    const body: InvoiceFrom = { ...from, ...billExtras(form.values), ...ownBody(company.own, own) };
    const wrong = { ...companyProblems(company, 'invoices', body, { own }), ...extrasProblems(form.values, companyToday()) };
    if (Object.keys(wrong).length > 0) return form.mark(wrong);
    await make(body);
  }

  async function close() {
    if (isSending || !(await askToLeave(question, () => undefined))) return;
    stopAsking();
  }

  return (
    <Sheet
      title={title}
      busy={isSending}
      looks={form.looks}
      onClose={() => void close()}
      footer={
        <View style={styles.foot}>
          {isHeld ? <UnknownSavePanel save={save} what="invoice" /> : (
            <>
              <RefusalText refusal={refusal} shown={refusal ? marksOf(refusal.fields, MARKS).marked : []} />
              <Button label="Make invoice" icon="receipt-outline" onPress={() => void confirm()} loading={isSending} disabled={disabled} />
            </>
          )}
          <Button label="Back" variant="ghost" onPress={() => void close()} disabled={isSending} />
        </View>
      }
    >
      <SheetText>{text}</SheetText>
      {isShown(company, 'dueDate') ? <DayField label={fieldLabel(company, 'dueDate')} {...form.field('dueDate')} onChange={(dueDate) => typeIn({ dueDate })} disabled={disabled} min={companyToday()} isOptional={!isAsked(company, 'dueDate')} /> : null}
      {isShown(company, 'remarks') ? <TextField label={fieldLabel(company, 'remarks')} {...form.field('remarks')} onChange={(remarks) => typeIn({ remarks })} disabled={disabled} multiline maxLength={500} /> : null}
      <CompanyFields own={company.own} value={own} onChange={(answers) => typeIn({ own: answers })} errors={form.groupErrors('own')} disabled={disabled} />
    </Sheet>
  );
}

const styles = StyleSheet.create({ foot: { flexGrow: 1, flexShrink: 1, flexBasis: '100%', gap: spacing.xs } });
