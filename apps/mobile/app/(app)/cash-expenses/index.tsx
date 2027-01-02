import { useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ExpenseGate } from '@/components/cash/ExpenseGate';
import { ExpenseSheet } from '@/components/cash/ExpenseSheet';
import { DaysFilterSheet } from '@/components/DaysFilterSheet';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useCashExpenses } from '@/hooks/use-cash-expenses';
import { useListAddress } from '@/hooks/use-list-address';
import { useMoney } from '@/hooks/use-party-money';
import { useListShop } from '@/hooks/use-shop-scope';
import { isPosted, type CashExpense } from '@/lib/cash-expense';
import { rangeText } from '@/lib/day-range';
import { formatDate } from '@/lib/format';
import { DAY } from '@/lib/kit/address';
import { documentStatus } from '@/lib/kit/document-status';

/** Accounting › Money out › Cash expenses: small things paid in cash, each one entry in the books. */
export default function CashExpensesScreen() {
  return (
    <ExpenseGate>
      <Expenses />
    </ExpenseGate>
  );
}

function Expenses() {
  const shop = useListShop();
  const mayAdd = useCanMake('cash-expenses');
  const money = useMoney();
  const { asked, change, isFiltered, showAll } = useListAddress({ from: DAY, to: DAY });
  const list = useCashExpenses({ shopId: shop.shopId, ...asked });
  const [isFiltering, setFiltering] = useState(false);
  const [open, setOpen] = useState<CashExpense | null>(null);

  return (
    <Screen style={styles.screen}>
      <ListPage
        list={list}
        about="the cash expenses"
        part={JSON.stringify({ shopId: shop.shopId, ...asked })}
        add={mayAdd ? { label: 'New expense', onPress: () => router.push('/cash-expenses/new' as Href) } : null}
        empty={{ icon: 'wallet-outline', title: 'No cash expenses yet', message: 'Small things paid in cash, such as tea or a taxi. The store closing then expects so much less in the drawer.' }}
        shown={[rangeText(asked), shop.shown].filter(Boolean).join(' · ') || undefined}
        isFiltered={isFiltered}
        onShowAll={showAll}
        onFilter={() => setFiltering(true)}
        renderItem={(expense) => (
          <OpenCard
            title={[money(expense.amount), expense.note].filter(Boolean).join(' · ')}
            about={[formatDate(expense.date), expense.account, expense.method, expense.number, shop.nameOf(expense.shopId)].filter(Boolean).join(' · ')}
            statuses={isPosted(expense) ? [] : [documentStatus('cash-expense', expense.status)]}
            hint="Shows this expense"
            onPress={() => setOpen(expense)}
          />
        )}
      />
      {isFiltering ? <DaysFilterSheet title="Filter the expenses" range={asked} onShow={({ from, to }) => change({ from, to })} onClose={() => setFiltering(false)} /> : null}
      {open ? <ExpenseSheet expense={open} shop={shop.nameOf(open.shopId)} onClose={() => setOpen(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
