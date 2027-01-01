import { useRef, useState, type ReactElement } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { HrHeadedList } from '@/components/hr/HrHeadedList';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrTakeBackPaidSheet, THE_MONTHS } from '@/components/hr/HrMonthSheets';
import { HrOpenCard } from '@/components/hr/HrOpenCard';
import { HrText } from '@/components/hr/HrParts';
import { Button } from '@/components/ui';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrExport } from '@/hooks/use-hr-export';
import { fetchHrClosedPeople, useHrClosedPeople, useHrOpenLines } from '@/hooks/use-hr-months';
import { useWholeList } from '@/hooks/use-whole-list';
import { companyToday } from '@/lib/hr/clock';
import { formatDay, formatDayShort } from '@/lib/hr/dates';
import { attendanceExported } from '@/lib/hr/export-record';
import { hrKeys } from '@/lib/hr/hr-keys';
import { employeePath } from '@/lib/hr/hr-links';
import { closedFacts, daysOfText, firstDayOf, kindChips, lastDayOf, monthFile, nothingOpenText, openText, paidDayText, settlePage } from '@/lib/hr/month-text';
import type { ClosedPerson, OpenKind, OpenLine, OpenLinesPage, PaidDay } from '@/lib/hr/month-types';
import { openHrAddress } from '@/lib/hr/open-page';
import { spacing } from '@/theme';

type Props = {
  month: string;
  shopId?: string;
  /** Nothing is asked behind another page. */
  isInFront: boolean;
  /** What the page says about the month, above the rows. */
  head: ReactElement;
};

/** What has to be settled before the month can be closed. Each line opens the page where that is done. */
export function HrOpenLines({ month, shopId, isInFront, head, kind, onKind, foot }: Props & { kind?: OpenKind; onKind: (kind: string) => void; foot: ReactElement | null }) {
  const { list, first } = useHrOpenLines({ month, kind, shopId }, isInFront);
  // The chips stay where they are while another kind loads.
  const known = useRef<{ of?: string; counts: OpenLinesPage['counts'] }>({ counts: {} });
  if (first) known.current = { of: shopId, counts: first.counts };
  const chips = kindChips(known.current.of === shopId ? known.current.counts : {});
  const isNothing = chips.length === 0;
  function open(line: OpenLine) {
    const page = settlePage(line);
    if (page) router.push(page);
    else openHrAddress(employeePath(line.employeeId, 'login'));
  }
  return (
    <HrHeadedList
      list={list}
      about="what is open"
      readAgain={hrKeys.months}
      head={
        <View style={styles.head}>
          {head}
          {isNothing ? null : <FilterChips value={kind ?? ''} onChange={onKind} options={chips} />}
        </View>
      }
      renderItem={(line) => (
        <HrOpenCard title={line.name} about={line.employeeCode} hint="Opens the page where it is settled" onPress={() => open(line)}>
          <HrText>{`${formatDayShort(line.date)}: ${openText(line)}`}</HrText>
        </HrOpenCard>
      )}
      empty={isNothing
        ? { icon: 'checkmark-circle-outline', title: 'Nothing is open', message: nothingOpenText(month, shopId, companyToday()) }
        : { icon: 'checkmark-circle-outline', title: 'Nothing of this is open', message: 'Choose another kind.', actionLabel: 'Show everything', onAction: () => onKind('') }}
      foot={foot}
    />
  );
}

const personId = ({ employeeId }: ClosedPerson) => employeeId;
/** What stands in a closed month, person by person, and the days that were changed after it was paid. */
export function HrClosedPeople({ month, shopId, isInFront, head, mayChange, sender }: Props & { mayChange: boolean; sender: HrSender }) {
  const query = useHrClosedPeople({ month, shopId }, isInFront);
  const { exporting, exportList } = useHrExport();
  const [takingBack, setTakingBack] = useState<{ day: PaidDay; name: string } | null>(null);
  const list = useWholeList(query, query.data ?? [], personId);
  const share = () =>
    exportList<ClosedPerson>({
      rows: () => fetchHrClosedPeople({ month, shopId }),
      record: (rows) => attendanceExported({ from: firstDayOf(month), to: lastDayOf(month), shopId }, rows),
      file: (rows) => monthFile(month, rows),
    });
  return (
    <>
      <HrHeadedList
        list={list}
        about="the closed days"
        readAgain={hrKeys.months}
        head={
          <View style={styles.head}>
            {head}
            {list.view === 'rows' ? <Button label="Export" icon="share-outline" variant="secondary" size="sm" fullWidth={false} loading={exporting} accessibilityLabel="Export this list as a file" onPress={() => void share()} /> : null}
          </View>
        }
        renderItem={(row) => (
          <HrFoldedRow title={row.name} text={`${daysOfText(row)}${row.paidDays.length > 0 ? '. Changed since it was paid' : ''}`} facts={closedFacts(row)}>
            {row.paidDays.length > 0 ? (
              <View style={styles.paid}>
                <HrText tone="strong">Changed since it was paid</HrText>
                {row.paidDays.map((day) => (
                  <View key={day.id} style={styles.paidDay}>
                    <HrText>{`${formatDay(day.date)}: ${paidDayText(day)}`}</HrText>
                    {mayChange ? <Button label="Take back" variant="secondary" size="sm" fullWidth={false} disabled={sender.isBusy(THE_MONTHS)} accessibilityLabel={`Take back: ${row.name}, ${formatDay(day.date)}`} onPress={() => setTakingBack({ day, name: row.name })} /> : null}
                  </View>
                ))}
              </View>
            ) : null}
          </HrFoldedRow>
        )}
        empty={{ icon: 'people-outline', title: 'Nobody was closed here', message: 'Choose another shop.' }}
      />
      {takingBack ? <HrTakeBackPaidSheet {...takingBack} sender={sender} onClose={() => setTakingBack(null)} /> : null}
    </>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.md },
  paid: { flexBasis: '100%', gap: spacing.sm },
  paidDay: { gap: spacing.xs },
});
