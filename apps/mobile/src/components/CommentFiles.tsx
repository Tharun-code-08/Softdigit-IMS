import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { Buttons } from '@/components/kit/Parts';
import { Button, IconButton } from '@/components/ui';
import type { PickFrom, RecordComments } from '@/hooks/use-record-comments';
import { pendingOf, wayOf, type CommentFile, type RecordComment } from '@/lib/comments';
import { formatSize } from '@/lib/files/file-kinds';
import { colors, spacing, typography } from '@/theme';

/** One file: its name, its size or how it stands, and what can be done with it. */
function Line({ name, about, isWrong = false, children }: { name: string; about: string | null; isWrong?: boolean; children?: ReactNode }) {
  return (
    <View style={styles.line}>
      <Ionicons name="document-attach-outline" size={20} color={colors.muted} style={styles.icon} />
      <View style={styles.words}>
        <Text style={styles.name}>{name}</Text>
        {about ? <Text style={[styles.about, isWrong && styles.wrong]} accessibilityLiveRegion="polite">{about}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/** A file of a comment: to open it, or to send it once more when it has not arrived. */
export function FileLine({ comments, comment, file }: { comments: RecordComments; comment: RecordComment; file: CommentFile }) {
  const { files, held, uploads, isReadOnly, isDeleting, isPicking, isMine, sendAgain, chooseAgain, remove } = comments;
  const { name, size } = file;
  const canDelete = comment.canDelete && !isReadOnly;
  const isReady = file.state === 'READY';
  const { text, isWrong, does } = pendingOf(name, { isMine: isMine(comment) && !isReadOnly, upload: uploads.get(file.key), isHeld: held.has(file.key) });
  const isGoing = !isReady && !isWrong && uploads.has(file.key);
  const way = wayOf(file);
  return (
    <Line name={name} about={isReady ? (size === null ? null : formatSize(size)) : text} isWrong={!isReady && isWrong}>
      {isReady ? <Button label={way} accessibilityLabel={`${way}: ${name}`} variant="secondary" size="sm" fullWidth={false} loading={files.opening === file.id} disabled={files.opening !== null} onPress={() => void files.open(comment.id, file)} /> : null}
      {!isReady && does === 'again' ? <Button label="Try again" accessibilityLabel={`Try ${name} again`} variant="secondary" size="sm" fullWidth={false} onPress={() => void sendAgain(comment, file)} /> : null}
      {!isReady && does === 'choose' ? <Button label="Choose" accessibilityLabel={`Choose ${name} again`} variant="secondary" size="sm" fullWidth={false} disabled={isPicking} onPress={() => void chooseAgain(comment, file)} /> : null}
      {canDelete && !isGoing && !isDeleting ? <IconButton icon="trash-outline" variant="plain" accessibilityLabel={`Delete ${name}`} onPress={() => void remove(comment, file)} /> : null}
    </Line>
  );
}

/** A file that was picked and is not sent yet. */
export function PickedLine({ name, size, disabled, onTakeOut }: { name: string; size: number; disabled: boolean; onTakeOut: () => void }) {
  return <Line name={name} about={formatSize(size)}>{disabled ? null : <IconButton icon="close" variant="plain" accessibilityLabel={`Remove ${name}`} onPress={onTakeOut} />}</Line>;
}

/** The ways to a file. `photo`: what the first one says. */
export function PickButtons({ photo = 'Take photo', disabled, onPick }: { photo?: string; disabled: boolean; onPick: (from: PickFrom) => void }) {
  return (
    <Buttons>
      <Button label={photo} icon="camera-outline" variant="secondary" size="sm" fullWidth={false} disabled={disabled} onPress={() => onPick('camera')} />
      <Button label="From gallery" icon="images-outline" variant="secondary" size="sm" fullWidth={false} disabled={disabled} onPress={() => onPick('gallery')} />
      <Button label="PDF" icon="document-outline" variant="secondary" size="sm" fullWidth={false} disabled={disabled} onPress={() => onPick('pdf')} />
    </Buttons>
  );
}

const styles = StyleSheet.create({
  // With a long name or large text the buttons go below it.
  line: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  icon: { marginTop: 2 },
  words: { flexGrow: 1, flexShrink: 1, flexBasis: 120, gap: 2 },
  name: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.text },
  about: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  wrong: { color: colors.danger },
});
