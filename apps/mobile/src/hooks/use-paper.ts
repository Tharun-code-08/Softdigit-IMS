import { useRef, useState } from 'react';
import { File } from 'expo-file-system';
import * as Print from 'expo-print';
import * as Sharing from 'expo-sharing';
import { NotSentError } from '@/lib/errors';
import { paperProblem, type Paper } from '@/lib/kit/hand-over';
import { isOnline } from '@/lib/network';
import { downloadPdfFile } from '@/lib/pdf-download';

const NO_SIGNAL = 'You’re offline. Connect to the internet to get this document.';

/** What each file holds: two documents with the same number go by the same name, and the one below must not hand on the other. */
const inFile = new Map<string, string>();

/**
 * The PDF of a document, to share and to print. The server makes only some in a minute, so the page gets it once and uses the
 * file again until the record is another one or the page closes, also without a signal.
 */
export function usePaper(paper: Paper | null) {
  const kept = useRef<string | null>(null);
  const isBusy = useRef(false);
  const [busy, setBusy] = useState<'share' | 'print' | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function fileOf({ url, filename, version, shopId }: Paper): Promise<string> {
    const before = kept.current;
    const document = `${url} ${version}`;
    // The phone may have cleared its cache meanwhile.
    if (before && inFile.get(before) === document && new File(before).exists) return before;
    if (!isOnline()) throw new NotSentError(NO_SIGNAL);
    const file = await downloadPdfFile(url, filename, shopId);
    inFile.set(file, document);
    kept.current = file;
    return file;
  }

  async function run(what: 'share' | 'print', hand: (file: string) => Promise<unknown>): Promise<void> {
    if (!paper || isBusy.current) return;
    isBusy.current = true;
    setBusy(what);
    setProblem(null);
    try {
      await hand(await fileOf(paper));
    } catch (error) {
      setProblem(paperProblem(error));
    } finally {
      isBusy.current = false;
      setBusy(null);
    }
  }

  return {
    busy,
    problem,
    share: () => run('share', async (file) => {
      if (!(await Sharing.isAvailableAsync())) throw new NotSentError('This phone cannot share files.');
      await Sharing.shareAsync(file, { mimeType: 'application/pdf', UTI: 'com.adobe.pdf' });
    }),
    // Closing the print screen ends here too, so it does not say that anything failed.
    print: () => run('print', (file) => Print.printAsync({ uri: file }).catch(() => undefined)),
    forgetProblem: () => setProblem(null),
  };
}

export type PaperHandle = ReturnType<typeof usePaper>;
