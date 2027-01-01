import { useCallback } from 'react';
import { Alert, Image, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, useFocusEffect, useLocalSearchParams, type Href } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { confirmAlert } from '@/components/ConfirmSheet';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { PermissionGate } from '@/components/PermissionGate';
import { SectionHeader } from '@/components/SectionHeader';
import { StaleNotice } from '@/components/StaleNotice';
import { StatusBadge } from '@/components/StatusBadge';
import { showToast } from '@/components/Toast';
import { Button, Card, ListRow, Muted, Screen, Title } from '@/components/ui';
import { useAddReturnPhoto, useRemoveReturnPhoto, useSupplierReturn, useSupplierReturnAction } from '@/hooks/use-supplier-returns';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { uploadAssetUrl } from '@/lib/asset-url';
import { formatCurrency, formatDate, humanizeCode } from '@/lib/format';
import { isOnline } from '@/lib/network';
import { hasPermission } from '@/lib/permissions';
import { REASONS } from '@/lib/supplier-return';
import { useAuthStore } from '@/store/authStore';
import { colors, radius, spacing, typography } from '@/theme';

const MAX_PHOTO_BYTES = 5 * 1024 * 1024;
const NO_EMAIL = 'The supplier has no email address, so this return cannot be emailed. Add one first.';
const ADD_EMAIL = 'Add the supplier’s email';
const reasonLabel = (code: string) => REASONS.find((r) => r.value === code)?.label ?? humanizeCode(code);

/**
 * A supplier return (mobile 3.4, V3): its lines and photos of the goods; send it to the supplier (emailed) and record
 * that they accepted it. One made without a goods receipt can also be posted at once. Stock leaves when it is posted
 * or accepted. The server checks every step.
 */
export default function SupplierReturnScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const query = useSupplierReturn(id);
  const action = useSupplierReturnAction();
  const addPhoto = useAddReturnPhoto();
  const removePhoto = useRemoveReturnPhoto();
  const ret = query.data;
  const readOnly = useReadOnlyPlan();
  const canWrite = !readOnly && hasPermission(user, 'shop:write');
  // The server emails the return, and refuses while the supplier has no address.
  const noEmail = !!ret?.supplier && !ret.supplier.email?.trim();
  // Read again on coming back, so that an address just added is seen.
  const { refetch } = query;
  useFocusEffect(
    useCallback(() => {
      void refetch();
    }, [refetch]),
  );
  // The server takes and removes photos on a draft only.
  const editPhotos = canWrite && ret?.status === 'DRAFT';

  function run(kind: 'submit' | 'send' | 'acknowledge' | 'post' | 'cancel', title: string, message: string, done: string) {
    confirmAlert(title, message, [
      { text: 'Back', style: 'cancel' },
      {
        text: title,
        style: kind === 'cancel' ? 'destructive' : 'default',
        onPress: async () => {
          if (!isOnline()) return void Alert.alert('You’re offline', 'Connect to the internet and try again.');
          try {
            await action.mutateAsync({ id, action: kind });
            showToast(done);
          } catch (error) {
            Alert.alert('Not done', getApiErrorMessage(error));
          }
        },
      },
    ]);
  }

  async function attach(source: 'camera' | 'library') {
    const permission = source === 'camera' ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) return void Alert.alert('No access', source === 'camera' ? 'Allow the camera in your phone’s settings to take photos.' : 'Allow photos in your phone’s settings to pick one.');
    const options: ImagePicker.ImagePickerOptions = { mediaTypes: ['images'], quality: 0.6, exif: false };
    const result = source === 'camera' ? await ImagePicker.launchCameraAsync(options) : await ImagePicker.launchImageLibraryAsync(options);
    const asset = result.canceled ? null : result.assets[0];
    if (!asset) return;
    if (asset.fileSize && asset.fileSize > MAX_PHOTO_BYTES) return void Alert.alert('Photo too large', 'Photos must be 5 MB or smaller.');
    const type = asset.mimeType ?? 'image/jpeg';
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(type)) return void Alert.alert('Not a supported photo', 'Use a JPEG, PNG or WebP photo.');
    try {
      await addPhoto.mutateAsync({ id, uri: asset.uri, name: asset.fileName ?? `return-photo.${type.split('/')[1]}`, type });
      showToast('Photo added');
    } catch (error) {
      Alert.alert('Photo not added', getApiErrorMessage(error));
    }
  }

  function remove(imageId: string) {
    confirmAlert('Remove photo', 'Remove this photo from the return?', [
      { text: 'Back', style: 'cancel' },
      {
        text: 'Remove',
        style: 'destructive',
        onPress: async () => {
          try {
            await removePhoto.mutateAsync({ id, imageId });
          } catch (error) {
            Alert.alert('Not removed', getApiErrorMessage(error));
          }
        },
      },
    ]);
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen>
        <ScrollView refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
          {query.isLoading ? (
            <DetailSkeleton />
          ) : !ret ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load the return.')} onRetry={() => query.refetch()} />
          ) : (
            <>
              {/* Read again on every return to the screen: a failed read keeps what is shown. */}
              {query.isError ? <StaleNotice onRetry={() => void query.refetch()} /> : null}
              <Title>{ret.returnNumber}</Title>
              <View style={styles.badgeRow}>
                <StatusBadge status={ret.status} />
              </View>
              <Card>
                <DetailField label="Supplier" value={ret.supplier?.supplierName ?? '—'} />
                <DetailField label="Date" value={formatDate(ret.returnDate)} />
                <DetailField label="Value" value={formatCurrency(ret.totalValue)} />
                {ret.remarks ? <DetailField label="Remarks" value={ret.remarks} /> : null}
              </Card>
              {ret.goodsReceipt ? (
                <Link href={`/goods-receipts/${ret.goodsReceipt.id}` as Href} asChild>
                  <ListRow title={`From receipt ${ret.goodsReceipt.grNumber}`} />
                </Link>
              ) : null}

              <SectionHeader title="Lines" count={ret.items?.length ?? 0} icon="list-outline" />
              {(ret.items ?? []).map((item) => (
                <Card key={item.id}>
                  <Text style={styles.strong}>{item.product ? `${item.product.productCode} — ${item.product.description}` : 'Item'}</Text>
                  <Muted>{`${Number(item.quantity)} · ${reasonLabel(item.reasonCode)}`}</Muted>
                  {item.serialNumbers?.length ? <Muted>{`Serials: ${item.serialNumbers.join(', ')}`}</Muted> : null}
                </Card>
              ))}

              <SectionHeader title="Photos" count={ret.images?.length ?? 0} icon="camera-outline" />
              <View style={styles.photos}>
                {(ret.images ?? []).map((image) => {
                  const uri = uploadAssetUrl(image.publicUrl);
                  return uri ? (
                    <Pressable
                      key={image.id}
                      onLongPress={editPhotos ? () => remove(image.id) : undefined}
                      accessibilityLabel={editPhotos ? 'Photo of the goods. Long-press to remove.' : 'Photo of the goods'}
                    >
                      <Image source={{ uri }} style={styles.photo} />
                    </Pressable>
                  ) : null;
                })}
              </View>
              {(ret.images?.length ?? 0) === 0 ? <Muted>No photos yet.</Muted> : editPhotos ? <Muted>Long-press a photo to remove it.</Muted> : null}
              {editPhotos ? (
                <View style={styles.row}>
                  <View style={styles.flex}>
                    <Button label="Take photo" icon="camera-outline" variant="secondary" loading={addPhoto.isPending} disabled={addPhoto.isPending} onPress={() => void attach('camera')} />
                  </View>
                  <View style={styles.flex}>
                    <Button label="From gallery" icon="images-outline" variant="secondary" disabled={addPhoto.isPending} onPress={() => void attach('library')} />
                  </View>
                </View>
              ) : null}

              {canWrite && noEmail && (ret.status === 'DRAFT' || ret.status === 'SUBMITTED') ? (
                <View style={styles.actions}>
                  <Muted>{NO_EMAIL}</Muted>
                  {hasPermission(user, 'supplier:write') ? (
                    <Button label={ADD_EMAIL} icon="create-outline" variant="secondary" onPress={() => router.push(`/suppliers/edit?id=${ret.supplier?.id}` as Href)} />
                  ) : null}
                </View>
              ) : null}
              {canWrite && ret.status === 'DRAFT' ? (
                <View style={styles.actions}>
                  {noEmail ? null : (
                    <Button
                      label="Send to supplier"
                      icon="mail-outline"
                      loading={action.isPending}
                      onPress={() => run('submit', 'Send to supplier', `Email this return${ret.supplier?.email ? ` to ${ret.supplier.email}` : ''}? Stock leaves when they accept it.`, 'Return sent to the supplier')}
                    />
                  )}
                  {/* A return from a goods receipt leaves stock only once the supplier accepts it. */}
                  {ret.goodsReceipt ? null : (
                    <Button label="Post now" variant="secondary" disabled={action.isPending} onPress={() => run('post', 'Post now', 'Take the goods out of stock now, without emailing the supplier?', 'Return posted. Stock updated.')} />
                  )}
                  <Button label="Cancel return" variant="danger" disabled={action.isPending} onPress={() => run('cancel', 'Cancel return', 'Cancel this return? Nothing leaves stock.', 'Return cancelled')} />
                </View>
              ) : null}
              {canWrite && ret.status === 'SUBMITTED' ? (
                <View style={styles.actions}>
                  <Button label="Supplier accepted" icon="checkmark-circle-outline" loading={action.isPending} onPress={() => run('acknowledge', 'Supplier accepted', 'Record that the supplier accepted the return? The goods leave stock.', 'Return accepted. Stock updated.')} />
                  {noEmail ? null : (
                    <Button label="Email again" variant="secondary" disabled={action.isPending} onPress={() => run('send', 'Email again', 'Email this return to the supplier again?', 'Email sent again')} />
                  )}
                  <Button label="Cancel return" variant="danger" disabled={action.isPending} onPress={() => run('cancel', 'Cancel return', 'Cancel this return? Nothing leaves stock.', 'Return cancelled')} />
                </View>
              ) : null}
            </>
          )}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  badgeRow: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md },
  strong: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm },
  photo: { width: 96, height: 96, borderRadius: radius.md, backgroundColor: colors.card },
  row: { flexDirection: 'row', gap: spacing.sm },
  flex: { flex: 1 },
  actions: { gap: spacing.sm, marginTop: spacing.lg, marginBottom: spacing['2xl'] },
});
