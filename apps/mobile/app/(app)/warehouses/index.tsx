import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useShopScope } from '@/hooks/use-shop-scope';
import { useShops, type Shop } from '@/hooks/use-shops';
import { useWholeList } from '@/hooks/use-whole-list';
import { shopStatus, warehousesOf } from '@/lib/warehouses';

const idOf = ({ id }: Shop) => id;

/** Stock › Warehouses: the shops that the person may use. */
export default function WarehousesScreen() {
  const query = useShops();
  const { shops } = useShopScope();
  const list = useWholeList(query, warehousesOf(query.data ?? [], shops), idOf);

  return (
    <PermissionGate permission={['shop:read', 'store:read']}>
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the warehouses"
          part=""
          empty={{ icon: 'business-outline', message: 'No warehouses found.' }}
          renderItem={({ id, shopName, shopNumber, isActive }) => (
            <OpenCard title={shopName} about={`#${shopNumber}`} statuses={[shopStatus(isActive)]} hint="Opens the warehouse" onPress={() => router.push(`/warehouses/${id}` as Href)} />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
