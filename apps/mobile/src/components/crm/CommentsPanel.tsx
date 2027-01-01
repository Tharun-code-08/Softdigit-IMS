import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { Panel, Words } from '@/components/crm/bits';
import { Retry } from '@/components/crm/Tasks';
import { Button, Input, Muted } from '@/components/ui';
import { useComments, useCrmAccess, useCrmAction } from '@/hooks/use-crm';
import { whenText } from '@/lib/crm/when';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';
import { spacing } from '@/theme';

const SHOWN = 5;

/** What colleagues wrote to each other on a lead or a deal: a notice that names somebody leads here. Files open on the website. */
export function CommentsPanel({ kind, id }: { kind: 'leads' | 'deals'; id: string }) {
  const access = useCrmAccess();
  const comments = useComments(kind, id);
  const action = useCrmAction();
  const [text, setText] = useState('');
  const [all, setAll] = useState(false);
  /** The comment keeps its key itself: the same words pressed twice are one comment. */
  const [sent, setSent] = useState<RequestKey | null>(null);
  const said = (comments.data ?? []).filter((one) => one.body !== null);
  const shown = all ? said : said.slice(-SHOWN);
  const add = async () => {
    const body = text.trim();
    if (!body) return;
    const key = requestKeyFor(sent, body, newSaveKey);
    setSent(key);
    if (await action.run({ path: `/crm/${kind}/${id}/comments`, body: { body, key: key.key } })) {
      setText('');
      setSent(null);
    }
  };
  return (
    <Panel title="Comments">
      {said.length > SHOWN ? <Button label={all ? 'Show less' : `Show all ${said.length}`} variant="ghost" size="sm" onPress={() => setAll(!all)} /> : null}
      {shown.map((one) => (
        <View key={one.id} style={styles.comment}>
          <Muted>{`${one.author.name} · ${whenText(one.createdAt)}`}</Muted>
          {one.body ? <Words>{one.body}</Words> : null}
          {one.files.length > 0 ? <Muted>{`${one.files.map((file) => file.name).join(', ')}. Open files on the website.`}</Muted> : null}
        </View>
      ))}
      {comments.isPending ? <Muted>Loading…</Muted> : comments.isError && !comments.data ? <Retry what="comments" onPress={() => void comments.refetch()} /> : said.length === 0 ? <Muted>No comments yet.</Muted> : null}
      {access.write ? (
        <>
          <Input accessibilityLabel="Add a comment" placeholder="Add a comment" value={text} onChangeText={setText} maxLength={2000} multiline error={action.problem} />
          {text.trim() ? <Button label="Add comment" variant="secondary" size="sm" loading={action.busy} onPress={() => void add()} /> : null}
        </>
      ) : null}
    </Panel>
  );
}

const styles = StyleSheet.create({ comment: { gap: 2, paddingVertical: spacing.xs } });
