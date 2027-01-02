import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, Stack, useLocalSearchParams, type Href } from 'expo-router';
import { BooksGate } from '@/components/BooksGate';
import { OfEveryShop } from '@/components/BooksReport';
import { DaysFilterSheet } from '@/components/DaysFilterSheet';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { FigureRow } from '@/components/FigureRow';
import { HeadedList } from '@/components/kit/HeadedList';
import { OpenCard } from '@/components/kit/OpenCard';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { DayStepper } from '@/components/kit/Steppers';
import { Button, EmptyState, Screen } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { cashBookKeys, useCashAccounts, useCashLines } from '@/hooks/use-cash-book';
import { useListAddress } from '@/hooks/use-list-address';
import { useMoney } from '@/hooks/use-party-money';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { accountText, daysOf, daysText, ledgerDays, type CashAccount, type LedgerLine } from '@/lib/cash-book';
import { formatDate } from '@/lib/format';
import { DAY } from '@/lib/kit/address';
import { companyToday } from '@/lib/kit/clock';
import type { Status } from '@/lib/kit/status';
import { ledgerRoute } from '@/lib/ledger-route';
import { isBoundToShops } from '@/lib/working-shop';

/** What came in and went out of one cash or bank account, by days. An account of another kind is not found here, as the website has those. */
export default function CashEntriesScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  return (
    <BooksGate>
      <OneAccount id={id} />
    </BooksGate>
  );
}

function OneAccount({ id }: { id: string }) {
  const { query, accounts } = useCashAccounts();
  const account = accounts?.find((one) => one.id === id);
  if (account) return <Entries account={account} />;
  if (accounts) return <Screen><EmptyState icon="search-outline" title="Not found" message="This is none of your cash and bank accounts, or there is nothing in it today. The website has all accounts." /></Screen>;
  return <Screen>{query.isError ? <ErrorState message="Could not load this account." onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;
}

function Entries({ account }: { account: CashAccount }) {
  const canChoose = useServerCan('ledger-pages');
  const today = companyToday();
  const { asked, change } = useListAddress({ from: DAY, to: DAY }, ['from', 'to']);
  const days = ledgerDays(asked, today, canChoose);
  const list = useCashLines(account.id, days);
  const now = useActionContext();
  const { shops } = useShopScope();
  const boundTo = isBoundToShops(now.me.role) ? shops.map(({ id }) => id) : null;
  const money = useMoney();
  const [isChoosing, setChoosing] = useState(false);
  const isOneDay = days.from === days.to;
  const { first } = list;

  function drawLine(line: LedgerLine) {
    const about = [line.text, formatDate(line.date), `${money(line.after)} after it`].filter(Boolean).join(' · ');
    const statuses: Status[] = [{ label: `${line.isIn ? 'In' : 'Out'} ${money(line.amount)}`, tone: line.isIn ? 'success' : 'danger' }];
    const route = ledgerRoute(line, now, boundTo);
    if (route) return <OpenCard title={line.title} about={about} statuses={statuses} hint="Opens the document" onPress={() => router.push(route as Href)} />;
    return (
      <Section>
        <Words tone="strong">{line.title}</Words>
        <Words tone="muted">{about}</Words>
        <Statuses statuses={statuses} />
      </Section>
    );
  }

  return (
    <Screen style={styles.screen}>
      <Stack.Screen options={{ title: account.name }} />
      <HeadedList
        list={list}
        about="the entries"
        readAgain={cashBookKeys.all}
        empty={{ icon: 'swap-vertical-outline', message: isOneDay ? 'Nothing came in or went out on this day.' : 'Nothing came in or went out on these days.' }}
        head={
          <>
            <OfEveryShop />
            <Words tone="muted">{`${money(account.balance)} now · ${accountText(account, money)}`}</Words>
            {isOneDay ? <DayStepper value={days.to} max={today} onChange={(day) => change({ from: day, to: day })} /> : <Words tone="strong">{daysText(days)}</Words>}
            {canChoose ? (
              <Buttons>
                <Button label="Choose days" icon="calendar-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setChoosing(true)} />
                {days.from === today ? null : <Button label="Show today" variant="ghost" size="sm" fullWidth={false} onPress={() => change({ from: '', to: '' })} />}
              </Buttons>
            ) : null}
            {first ? (
              <Section warning={first.isCut}>
                <FigureRow label="At the start" value={money(first.atStart)} />
                {first.isCut ? <Words>Too many entries on this day. The website shows them all.</Words> : (
                  <>
                    <FigureRow label="In" value={money(first.cameIn)} />
                    <FigureRow label="Out" value={money(first.wentOut)} />
                    <FigureRow label="At the end" value={money(first.atEnd)} isMain isLate={first.atEnd < 0} />
                  </>
                )}
              </Section>
            ) : null}
          </>
        }
        renderItem={drawLine}
      />
      {isChoosing ? <DaysFilterSheet title="Choose days" range={daysOf(days)} onShow={({ from, to }) => change({ from, to })} onClose={() => setChoosing(false)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
