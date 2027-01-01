import { useState } from 'react';
import { Image, StyleSheet } from 'react-native';
import { api } from '@/api/client';
import { CrmSheet } from '@/components/crm/bits';
import { showToast } from '@/components/Toast';
import { Button } from '@/components/ui';
import { kindText } from '@/lib/crm/chat';
import type { ChatMessage } from '@/lib/crm/types';
import { describeError } from '@/lib/errors';
import { formatSize, isPicture, pictureUri, type HrFile } from '@/lib/hr/file-kinds';
import { openHrFile } from '@/lib/hr/share-file';
import { safeFileName } from '@/lib/pdf-rules';
import { colors, radius } from '@/theme';

const FILE_MS = 120_000;
/** Meta gives a photo no name: the phone needs one with the right ending to open it. */
const ENDING: Record<string, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf', 'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'video/mp4': 'mp4' };

/**
 * A photo or a file of a chat. A photo is shown from the memory. Another file opens in the app that the phone has for it, with
 * the way of the HR files: it is on the phone only until it is handed on, and goes at sign-out.
 */
export function ChatFile({ chatId, message }: { chatId: string; message: ChatMessage }) {
  const [busy, setBusy] = useState(false);
  const [picture, setPicture] = useState<string | null>(null);
  const { name, type, size } = message.file ?? { name: null, type: null, size: null };
  const mimeType = (type ?? '').split(';')[0].trim() || 'application/octet-stream';
  const label = name ?? kindText(message.kind);
  const open = async () => {
    setBusy(true);
    try {
      const { data } = await api.get<ArrayBuffer>(`/crm/inbox/${chatId}/messages/${message.id}/file`, { responseType: 'arraybuffer', timeout: FILE_MS });
      const file: HrFile = { name: safeFileName(name ?? `file.${ENDING[mimeType] ?? 'bin'}`), mimeType, content: new Uint8Array(data) };
      if (isPicture(file)) setPicture(pictureUri(file));
      else await openHrFile(file);
    } catch (error) {
      showToast(describeError(error, 'Could not open the file.').message, 'error', 4000);
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <Button label={size ? `${label} (${formatSize(size)})` : label} icon="document-attach-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Open ${label}`} loading={busy} onPress={() => void open()} />
      {picture ? (
        <CrmSheet title={label} onClose={() => setPicture(null)} footer={<Button label="Close" size="sm" onPress={() => setPicture(null)} />}>
          <Image source={{ uri: picture }} style={styles.image} resizeMode="contain" accessibilityLabel={label} />
        </CrmSheet>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ image: { width: '100%', height: 420, borderRadius: radius.md, backgroundColor: colors.borderLight } });
