import { useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrSection, HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import { COVER_WORDS, notRegisteredText } from '@/lib/hr/cover-form';
import { formatDate, formatMonth } from '@/lib/hr/dates';
import { paySetupPath } from '@/lib/hr/hr-pages';
import { dayOf } from '@/lib/hr/job-text';
import type { OpenCover, PfDecision } from '@/lib/hr/pay-types';
import { openText } from '@/lib/hr/salary-text';
import { colors, radius, spacing } from '@/theme';

type DecisionLine = Pick<PfDecision, 'month' | 'state' | 'reason' | 'by' | 'at'>;
/** What is proposed, as it is shown. */
export type HrProposal<Kind> = { month: string; cover: Kind; until: string | null };

/** `open`: what somebody has to decide about first. */
type About<Line extends DecisionLine, Kind extends string> = { covers: readonly Line[]; open: OpenCover<Kind> | null };
type Shared<Line extends DecisionLine, Kind extends string> = {
  scheme: 'PF' | 'ESI';
  /** Whether proposals are told, so that without one there is nothing to decide. */
  tellsOpen: boolean;
  mayDecide: boolean;
  /** Something is on its way, or the page is not up to date. */
  disabled: boolean;
  /** What a proposal means, in a few words. */
  textOf: (proposal: { cover: Kind; until: string | null }) => string;
  /** What a decision means, as whole sentences. */
  lineText: (line: Line) => string;
  onAccept: (proposal: HrProposal<Kind>) => void;
  onDecide: () => void;
};
type Props<Line extends DecisionLine, Kind extends string> = Shared<Line, Kind> & {
  /** In place of everything else, for whoever is not told: the same words about everybody. */
  notTold?: string;
  /** Null: the company is not registered. */
  about: About<Line, Kind> | null;
};

/** Whether a person is in PF, or in ESI: what needs a decision, what holds now, what is coming and what was before. The website's salary/CoverCard. */
export function HrCoverCard<Line extends DecisionLine, Kind extends string>({ scheme, notTold, about, ...rest }: Props<Line, Kind>) {
  return (
    <HrSection title={scheme}>
      {notTold ? <HrText>{notTold}</HrText> : about ? <Decisions scheme={scheme} about={about} {...rest} /> : (
        <>
          <HrText>{notRegisteredText(scheme)}</HrText>
          <HrRow title="Open Pay setup" to={paySetupPath()} />
        </>
      )}
    </HrSection>
  );
}

function Decisions<Line extends DecisionLine, Kind extends string>({ scheme, tellsOpen, about: { covers, open }, mayDecide, disabled, textOf, lineText, onAccept, onDecide }: Shared<Line, Kind> & { about: About<Line, Kind> }) {
  const [showsEarlier, setShowsEarlier] = useState(false);
  const inState = (state: DecisionLine['state']) => covers.filter((line) => line.state === state);
  const [current] = inState('CURRENT');
  const earlier = inState('PAST');
  const others = (lines: Line[]) => lines.map((line) => <HrItem key={line.month} first={false}><HrText>{`From ${formatMonth(line.month)}: ${lineText(line)}`}</HrText><Entered line={line} /></HrItem>);
  const proposed = open?.cover ? { month: open.month, cover: open.cover, until: open.until } : null;
  return (
    <>
      {open ? (
        <HrDecideBox title={openText(open, textOf)} texts={[open.why]}>
          {mayDecide ? (
            <HrButtons>
              {proposed ? <Button label="Accept" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`Accept what is proposed about ${scheme}`} onPress={() => onAccept(proposed)} /> : null}
              <Button label={proposed ? 'Choose something else' : 'Choose'} variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`${proposed ? 'Choose something else' : 'Choose'} about ${scheme}`} onPress={onDecide} />
            </HrButtons>
          ) : null}
        </HrDecideBox>
      ) : null}
      {current ? <View style={styles.part}><HrText tone="strong">{lineText(current)}</HrText><Entered line={current} /></View> : null}
      {!current && !open ? <HrText>{tellsOpen ? COVER_WORDS.nothingOpen : COVER_WORDS.notDecided}</HrText> : null}
      {others(inState('COMING'))}
      {showsEarlier ? others(earlier) : null}
      {earlier.length > 0 || (mayDecide && !open) ? (
        <HrButtons>
          {mayDecide && !open ? <Button label="Change" variant="secondary" size="sm" fullWidth={false} disabled={disabled} accessibilityLabel={`Change ${scheme}`} onPress={onDecide} /> : null}
          {earlier.length > 0 ? <Button label={showsEarlier ? 'Hide earlier decisions' : 'Show earlier decisions'} variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`${showsEarlier ? 'Hide' : 'Show'} earlier decisions about ${scheme}`} onPress={() => setShowsEarlier((now) => !now)} /> : null}
        </HrButtons>
      ) : null}
    </>
  );
}

function Entered({ line: { month, reason, by, at } }: { line: DecisionLine }) {
  return (
    <>
      <HrText tone="muted">{`Decided for ${formatMonth(month)} by ${by} on ${formatDate(dayOf(at))}`}</HrText>
      {reason ? <HrText>{`Reason: ${reason}`}</HrText> : null}
    </>
  );
}

/** What somebody has to decide, apart from what holds already. */
export function HrDecideBox({ title, texts, children }: { title: string; texts: readonly string[]; children?: ReactNode }) {
  return (
    <View style={styles.box}>
      <HrText tone="strong">{title}</HrText>
      {texts.map((text) => <HrText key={text}>{text}</HrText>)}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  part: { gap: spacing.xs },
  box: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.infoLight },
});
