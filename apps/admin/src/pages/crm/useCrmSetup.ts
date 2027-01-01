import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useState } from 'react';
import { apiErrorInfo } from '@/lib/api';
import { crmSetupApi, type CrmSetup, type SetupOverview, type SetupState } from '@/lib/crm-setup-api';
import { changedParts, editedSetup, editsAfterSave, samePart, versionInWords, type SetupEdits, type SetupPart } from '@/lib/crm-setup-editing';

export type Action = 'save' | 'publish' | 'go-back' | 'discard' | 'load' | 'pack';
export type SetupNote = { from: Action; tone: 'ok' | 'error' | 'conflict'; text: string };
/** `changed`: somebody else was first, and the page must be loaded again. */
export type Outcome = 'done' | 'changed' | 'failed';

const SETUP_CHANGED = 'SETUP_CHANGED';

/** One customer's setup, the edits on the page, and everything that can be done with them. */
export function useCrmSetup(companyId: string) {
  const queryClient = useQueryClient();
  const queryKey = ['crm-setup', companyId];
  const query = useQuery({
    queryKey,
    queryFn: () => crmSetupApi.get(companyId),
    // Never read again behind the admin's back: with a newer revision the next save would overwrite somebody's draft
    // instead of being refused. "Load again" and opening the page read it.
    staleTime: Infinity,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const [edits, setEdits] = useState<SetupEdits>({});
  const [busy, setBusy] = useState<Action | null>(null);
  const [note, setNote] = useState<SetupNote | null>(null);

  const data = query.data;
  const view = useMemo(() => {
    if (!data) return null;
    const live = data.live.document;
    const saved = editedSetup(data.draft?.document ?? live, {}, live);
    const setup = editedSetup(data.draft?.document ?? live, edits, live);
    return {
      setup,
      saved,
      /** Parts that are not as the shop has them now. */
      changed: changedParts(setup, live),
      /** Parts typed on the page and not saved. */
      unsaved: changedParts(setup, saved),
      /** The shop's setup changed after the draft was made: it must be looked at and saved again before it can be published. */
      stale: data.draft !== null && data.draft.basedOn !== data.live.version,
    };
  }, [data, edits]);

  const dirty = (view?.unsaved.length ?? 0) > 0;
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  /** Runs one write. What went wrong is in `note`, and the edits stay. */
  const run = async (action: Action, call: () => Promise<SetupState>, done: (next: SetupState) => Omit<SetupNote, 'from'>): Promise<Outcome> => {
    if (busy) return 'failed';
    setBusy(action);
    setNote(null);
    try {
      const next = await call();
      // A write answers without the shops, the customer groups and what automations name: keep the ones we have.
      queryClient.setQueryData<SetupOverview>(queryKey, (before) => ({ ...next, shops: before?.shops ?? [], customerGroups: before?.customerGroups ?? [], templates: before?.templates ?? [], connections: before?.connections ?? [], emailTemplates: before?.emailTemplates ?? [], aiUse: before?.aiUse ?? [], packs: before?.packs ?? [] }));
      setNote({ from: action, ...done(next) });
      return 'done';
    } catch (error) {
      const info = apiErrorInfo(error);
      const changed = info.code === SETUP_CHANGED;
      setNote({ from: action, tone: changed ? 'conflict' : 'error', text: changed ? `Somebody changed this setup in the meantime. Nothing was ${action === 'save' ? 'saved' : 'changed'}.` : info.message });
      return changed ? 'changed' : 'failed';
    } finally {
      setBusy(null);
    }
  };

  const change = <P extends SetupPart>(part: P, value: CrmSetup[P]) => {
    setEdits((all) => {
      const { [part]: _old, ...others } = all;
      // Put back as it was saved: no edit any more, so loading again cannot lay an old copy over somebody's change.
      return view && samePart(part, { ...view.saved, [part]: value }, view.saved) ? others : { ...others, [part]: value };
    });
    // "Saved" is no longer true; a warning or an error stays until it is dealt with.
    setNote((now) => (now?.tone === 'ok' ? null : now));
  };

  const save = async (): Promise<Outcome> => {
    if (!data || !view) return 'failed';
    const sent = edits;
    return run('save', () => crmSetupApi.saveDraft(companyId, { revision: data.draft?.revision ?? 0, basedOn: data.live.version }, view.setup), () => {
      setEdits((all) => editsAfterSave(all, sent));
      return { tone: 'ok', text: 'Draft saved. The shop sees nothing until you publish.' };
    });
  };

  const publish = async (reason: string): Promise<Outcome> => {
    const revision = data?.draft?.revision;
    if (revision === undefined) return 'failed';
    return run('publish', () => crmSetupApi.publish(companyId, revision, reason), (next) => ({ tone: 'ok', text: `Version ${next.live.version} is live. The shop works with it now.` }));
  };

  /** Lays a pack on what the page shows. It becomes edits like any other: nothing is saved yet. */
  const applyPack = async (key: string): Promise<Outcome> => {
    if (!view || busy) return 'failed';
    setBusy('pack');
    setNote(null);
    try {
      const { document, kept } = await crmSetupApi.applyPack(companyId, view.setup, key);
      for (const part of changedParts(document, view.setup)) change(part, document[part]);
      const left = kept.length > 0 ? ` Kept as the shop has it: ${kept.join(', ')}.` : '';
      setNote({ from: 'pack', tone: 'ok', text: `The pack is on this page. Check it, then save the draft.${left}` });
      return 'done';
    } catch (error) {
      setNote({ from: 'pack', tone: 'error', text: apiErrorInfo(error).message });
      return 'failed';
    } finally {
      setBusy(null);
    }
  };

  const goBack = (version: number, reason: string) =>
    run('go-back', () => crmSetupApi.goBack(companyId, version, reason), (next) => ({ tone: 'ok', text: `The shop works with ${versionInWords(version)} again, now as version ${next.live.version}.` }));

  const discard = async (): Promise<Outcome> => {
    const revision = data?.draft?.revision;
    if (revision === undefined) return 'failed';
    return run('discard', () => crmSetupApi.discardDraft(companyId, revision), (next) => {
      setEdits({});
      return { tone: 'ok', text: `Draft thrown away. The shop still works with ${versionInWords(next.live.version)}.` };
    });
  };

  const undoEdits = () => {
    setEdits({});
    setNote(null);
  };

  const loadAgain = async (keepEdits: boolean) => {
    if (!keepEdits) setEdits({});
    setBusy('load');
    const result = await query.refetch();
    setBusy(null);
    if (result.isError) setNote({ from: 'load', tone: 'conflict', text: `Could not load it again. ${apiErrorInfo(result.error).message}` });
    else setNote({ from: 'load', tone: 'ok', text: keepEdits && dirty ? 'Loaded again. What you typed is still here: check it, then save.' : 'Loaded again.' });
  };

  return { query, data, view, dirty, busy, note, change, save, publish, applyPack, goBack, discard, undoEdits, loadAgain };
}
