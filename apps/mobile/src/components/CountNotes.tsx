import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { confirmAction } from '@/components/ConfirmSheet';
import { Buttons, Item, Section, Words } from '@/components/kit/Parts';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { heldBy, holdWords, notInIt, openNumbers, waitingWords, type CountEntry, type KeptNumber } from '@/lib/count-sheet';
import { describeError } from '@/lib/errors';
import { openNoticed } from '@/lib/open-ask-ai';
import { chooseNumber, deleteNumbers, seenOnCount, sendAllTheSame, sendCounts } from '@/lib/send-counts';
import { NOT_SENT_PAGE } from '@/lib/waiting-rules';
import { spacing } from '@/theme';

/** So many are named one by one. The others follow once these are settled. */
const NAMED = 5;
const needsSomebody = ({ state }: KeptNumber): boolean => state === 'again' || state === 'refused' || state === 'twice';

/** What the person has to know or to settle about the numbers of a count that came from this phone: on its pages, and among all that is not sent yet. */
export function CountNotes({ entry }: { entry: CountEntry | undefined }) {
  const [isBusy, setBusy] = useState(false);
  if (!entry) return null;
  const { countId, numbers, told, stop } = entry;
  const open = openNumbers(entry);
  const toSettle = open.filter(needsSomebody);
  const held = open.filter((number) => heldBy(number));
  const holds = [...new Set(held.flatMap((number) => { const by = heldBy(number); return by ? [holdWords(by)] : []; }))];
  const news = [...numbers.filter((number) => !open.includes(number)).map(({ code, words }) => `${code}: ${words ?? ''}`), ...told];

  function run(work: () => Promise<unknown>): void {
    setBusy(true);
    work().catch((error: unknown) => showToast(describeError(error).message, 'error', 4000)).finally(() => setBusy(false));
  }
  async function removeAll(): Promise<void> {
    const isSure = await confirmAction({ title: `Delete ${open.length === 1 ? 'this number' : `these ${open.length} numbers`}?`, message: 'They are on no other phone, and will not be sent.', confirmLabel: 'Delete', tone: 'danger', icon: 'trash-outline' });
    if (isSure) run(() => deleteNumbers(countId));
  }
  async function letGo(): Promise<void> {
    const isSure = await confirmAction({ title: 'Send them all the same?', message: 'While the goods of that document are not in the books, the count shows them as too many, or as missing.', confirmLabel: 'Send all the same' });
    if (isSure) run(() => sendAllTheSame(countId));
  }
  const small = (label: string, onPress: () => void, variant: 'secondary' | 'ghost' = 'secondary', about?: string) => <Button label={label} variant={variant} size="sm" fullWidth={false} accessibilityLabel={about} onPress={onPress} disabled={isBusy} />;

  return (
    <View style={styles.notes}>
      {stop && open.length > 0 ? (
        <Section title="Numbers that are not in this count" warning>
          <Words>{`${stop.words} ${stop.kind === 'closed' ? notInIt(open.length) : waitingWords(open.length)}`}</Words>
          <Buttons>
            {stop.kind === 'refused' ? small('Send again', () => run(() => sendCounts({ isAsked: true }))) : null}
            {small('Delete', () => void removeAll(), 'ghost')}
          </Buttons>
        </Section>
      ) : null}
      {holds.length > 0 && !stop ? (
        <Section title={held.length === 1 ? '1 number waits for a document' : `${held.length} numbers wait for a document`} warning>
          {holds.slice(0, NAMED).map((words) => <Words key={words}>{words}</Words>)}
          <Buttons>
            {small('Look in “Not sent yet”', () => openNoticed(NOT_SENT_PAGE))}
            {small('Send all the same', () => void letGo(), 'ghost')}
          </Buttons>
        </Section>
      ) : null}
      {toSettle.length > 0 && stop?.kind !== 'closed' ? (
        <Section title={toSettle.length === 1 ? '1 number needs you' : `${toSettle.length} numbers need you`} warning>
          {toSettle.slice(0, NAMED).map(({ itemId, code, state, words, quantity, theirs }, index) => (
            <Item key={itemId} first={index === 0}>
              <Words>{`${code}: ${words ?? ''}`}</Words>
              <Buttons>
                {state === 'twice' && theirs ? (
                  <>
                    {small(`Keep ${theirs.quantity}`, () => run(() => chooseNumber(countId, itemId, false)), 'secondary', `Keep ${theirs.quantity} for ${code}`)}
                    {small(`Take ${quantity ?? ''}`, () => run(() => chooseNumber(countId, itemId, true)), 'secondary', `Take ${quantity ?? ''} for ${code}`)}
                  </>
                ) : small('Delete this number', () => run(() => deleteNumbers(countId, itemId)), 'ghost', `Delete the number of ${code}`)}
              </Buttons>
            </Item>
          ))}
        </Section>
      ) : null}
      {news.length > 0 ? (
        <Section title="Counted by others too">
          {news.slice(0, NAMED).map((words) => <Words key={words}>{words}</Words>)}
          {news.length > NAMED ? <Words tone="muted">{`And ${news.length - NAMED} more like these.`}</Words> : null}
          <Buttons>{small('OK', () => run(() => seenOnCount(countId)), 'secondary', 'I have read this')}</Buttons>
        </Section>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({ notes: { gap: spacing.sm } });
