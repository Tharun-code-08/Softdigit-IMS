import { Fragment } from 'react';
import { router, type Href } from 'expo-router';
import { BooksGate } from '@/components/BooksGate';
import { BooksReport } from '@/components/BooksReport';
import { FigureRow } from '@/components/FigureRow';
import { Section } from '@/components/kit/Parts';
import { OwedRow } from '@/components/OwedRow';
import { SectionHeader } from '@/components/SectionHeader';
import { EmptyState, Muted } from '@/components/ui';
import { useCashAccounts } from '@/hooks/use-cash-book';
import { useMoney } from '@/hooks/use-party-money';
import { accountText, together, type CashKind } from '@/lib/cash-book';
import { formatDate } from '@/lib/format';

const KINDS: readonly { kind: CashKind; title: string }[] = [{ kind: 'CASH', title: 'Cash' }, { kind: 'BANK', title: 'Bank' }];

/** Accounting › Money in › Cash and bank: what is in each account now, and what came in and went out today. The other accounts of the books are on the website. */
export default function CashAndBankScreen() {
  return (
    <BooksGate>
      <CashAccounts />
    </BooksGate>
  );
}

function CashAccounts() {
  const { query, accounts = [] } = useCashAccounts();
  const money = useMoney();
  return (
    <BooksReport query={query} about="your cash and bank accounts" head={null}>
      {({ asOf }) => accounts.length === 0 ? <EmptyState icon="wallet-outline" message="There is no money in your cash and bank accounts, and none came in or went out today." /> : (
        <>
          <Muted>{`As of ${formatDate(asOf)}`}</Muted>
          {KINDS.map(({ kind, title }) => {
            const ofKind = accounts.filter((account) => account.kind === kind);
            return ofKind.length === 0 ? null : (
              <Fragment key={kind}>
                <SectionHeader title={title} />
                {ofKind.map((account) => (
                  <OwedRow key={account.id} name={account.name} text={accountText(account, money)} amount={money(account.balance)} isLate={account.balance < 0} hint="Opens its entries" onPress={() => router.push(`/cash-bank/${account.id}` as Href)} />
                ))}
              </Fragment>
            );
          })}
          <Section>
            <FigureRow label="Together" value={money(together(accounts))} isMain isLate={together(accounts) < 0} />
          </Section>
        </>
      )}
    </BooksReport>
  );
}
