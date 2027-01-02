import { useEffect, useState } from 'react';
import { StyleSheet } from 'react-native';
import { router, Stack, type Href } from 'expo-router';
import { BarcodeScanner } from '@/components/BarcodeScanner';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { TopButton } from '@/components/kit/TopButton';
import { PermissionGate } from '@/components/PermissionGate';
import { Muted, Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { findSerial, useSerialList } from '@/hooks/use-serials';
import { useWholeList } from '@/hooks/use-whole-list';
import { cleanBarcode } from '@/lib/barcode-clean';
import { describeError } from '@/lib/errors';
import { MOST_SERIALS, SERIAL_CHIPS, SERIAL_STATUSES, serialStatus, whereIs } from '@/lib/serial-units';

/** Inventory › Serial numbers: a unit of a product by its number. It can be in any shop or sold long ago, so the list is of every shop that the person may see. */
export default function SerialNumbersScreen() {
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: SERIAL_STATUSES });
  const query = useSerialList(asked);
  const rows = query.data ?? [];
  const list = useWholeList(query, rows, ({ id }) => id);
  const [isScanning, setScanning] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  /** The page of the unit that was scanned. It opens once the camera is closed. */
  const [page, setPage] = useState<string | null>(null);
  useEffect(() => {
    if (isScanning || page === null) return;
    setPage(null);
    router.push(page as Href);
  }, [isScanning, page]);

  async function onScanned(raw: string): Promise<boolean> {
    const code = cleanBarcode(raw) ?? raw;
    setProblem(null);
    try {
      const { units: found, isCut } = await findSerial(code);
      if (found.length === 0) {
        setProblem(isCut ? `Too many units have ${code} in their number to be sure. Search for it by its product code.` : `No unit has the serial number ${code}.`);
        return false;
      }
      if (found.length === 1) setPage(`/serial-numbers/${found[0].id}`);
      // The same number on two products.
      else change({ search: code, status: undefined });
      return true;
    } catch (error) {
      setProblem(describeError(error, 'Could not look up the serial number.').message);
      return false;
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <Stack.Screen options={{ headerRight: () => <TopButton label="Scan" icon="barcode-outline" onPress={() => setScanning(true)} /> }} />
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the serial numbers"
          part={JSON.stringify(asked)}
          search={{ value: asked.search, placeholder: 'Serial, product code or customer', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'qr-code-outline', title: 'No serial numbers yet', message: 'Mark a product as serialised on the website, then enter one serial for each unit when you receive it.' }}
          isFiltered={isFiltered}
          onShowAll={showAll}
          header={rows.length >= MOST_SERIALS ? <Muted>{`These are the latest ${MOST_SERIALS}. Type more of the number to find others.`}</Muted> : undefined}
          renderItem={(unit) => (
            <OpenCard
              title={unit.serial}
              about={[`${unit.product.productCode} ${unit.product.description}`, whereIs(unit)].join(' · ')}
              statuses={[serialStatus(unit.status)]}
              hint="Opens the serial number"
              onPress={() => router.push(`/serial-numbers/${unit.id}` as Href)}
            />
          )}
        >
          <FilterChips options={SERIAL_CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
        </ListPage>
      </Screen>
      <BarcodeScanner
        visible={isScanning}
        title="Scan a serial number"
        statusMessage={problem}
        statusTone="error"
        onScanned={onScanned}
        onClose={() => {
          setProblem(null);
          setScanning(false);
        }}
      />
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });
