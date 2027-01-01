import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useCreditNoteList, type CreditNote } from '@/hooks/use-credit-notes';
import { useListAddress } from '@/hooks/use-list-address';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { formatDate, formatMoney } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';

/** What it was given for. */
const madeFor = ({ invoice, return: back }: CreditNote) => (invoice ? `on ${invoice.invoiceNumber}` : back ? `return ${back.returnNumber}` : null);

/** Accounting › Credit notes: from returns, and given on their own. One is given from the page of its bill. */
export default function CreditNotesScreen() {
  const canSearch = useServerCan('document-search');
  const shop = useListShop(canSearch);
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useCreditNoteList({ shopId: shop.shopId, search: asked.search });

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the credit notes"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number, customer or invoice', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'return-down-back-outline', title: 'No credit notes yet', message: 'Give credit from the page of an invoice, or take goods back with a return.' }}
          add={null}
          shown={shop.shown}
          isFiltered={canSearch && isFiltered}
          onShowAll={showAll}
          renderItem={(note) => (
            <OpenCard
              title={`${note.creditNumber} · ${note.customer?.customerName ?? 'Customer'}`}
              about={[formatDate(note.creditDate), formatMoney(note.amount), madeFor(note), shop.nameOf(note.shopId)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('credit-note', note.status)]}
              hint="Opens the credit note"
              onPress={() => router.push(`/credit-notes/${note.id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
