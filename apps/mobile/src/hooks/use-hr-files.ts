import { useState } from 'react';
import { showToast } from '@/components/Toast';
import { usePlan } from '@/hooks/use-plan';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { getApiErrorMessage } from '@/lib/api-error';
import { isPicture, type HrFile } from '@/lib/hr/file-kinds';
import { isDoorClosed } from '@/lib/hr/hr-door';
import { openHrFile, saveHrFile, shareHrFile } from '@/lib/hr/share-file';
import { hrIdentity } from '@/lib/hr/who';
import { isReadOnlyPlan, readOnlyWords } from '@/lib/plan-facts';
import { useAuthStore } from '@/store/authStore';
import { isLocked } from '@/store/lockStore';

/** Long enough to read why there is no file. */
const WHY_MS = 6_000;

const whoIsHere = () => hrIdentity(useAuthStore.getState().user);

/** One for all pages: a second file would take the first away while it is shared. */
let isMaking = false;

export type HrFileWork = {
  /** Which button of the page it is, for `making`. */
  id?: string;
  /**
   * Gets the file, mostly with fetchHrFile (lib/hr/fetch-file). `mayGoOn`: to ask between two requests, and to stop with null
   * when it says no.
   */
  make: (mayGoOn: () => boolean) => Promise<HrFile | null>;
  /** Said when the server gave no reason, such as "Could not get the template". */
  failed: string;
  /** Lists and reports as files are part of a plan that runs. Papers that are there already can always be opened. */
  needsPlan?: boolean;
  /** Takes the reason of a failure, in place of a message that goes by itself. */
  onRefused?: (problem: string) => void;
};

/**
 * Files of HR, one at a time: `share` hands one to the phone's share sheet, `save` puts it into a folder of the phone, and `open` shows it in the app that
 * the phone has for it. A picture is never written to the phone: `open` gives it back, for HrPictureSheet (components/hr/HrPicture).
 */
export function useHrFiles() {
  const plan = usePlan();
  const screenOpen = useScreenOpen();
  const [making, setMaking] = useState<string | null>(null);

  async function run({ id = '', make, failed, needsPlan = false, onRefused }: HrFileWork, staysHere: boolean, give: (file: HrFile, mayGoOn: () => boolean) => Promise<HrFile | null>): Promise<HrFile | null> {
    const refuse = onRefused ?? ((problem: string) => showToast(problem, 'error', WHY_MS));
    if (isMaking) return null;
    if (needsPlan && isReadOnlyPlan(plan)) {
      refuse(readOnlyWords(plan?.reason ?? null));
      return null;
    }
    isMaking = true;
    setMaking(id);
    const whose = whoIsHere();
    // Each answer can take a while: nothing leaves the phone for somebody else, or while it is locked.
    const mayGoOn = () => whoIsHere() === whose && !isDoorClosed() && !isLocked() && (!staysHere || screenOpen());
    try {
      const file = await make(mayGoOn);
      return file && mayGoOn() ? await give(file, mayGoOn) : null;
    } catch (error) {
      refuse(getApiErrorMessage(error, failed));
      return null;
    } finally {
      isMaking = false;
      setMaking(null);
    }
  }

  return {
    /** The `id` of the one that is being made, or null. */
    making,
    share: async (work: HrFileWork): Promise<void> => {
      await run(work, false, async (file) => {
        await shareHrFile(file);
        return null;
      });
    },
    /** Only for a file that is uploaded somewhere with this phone: it stays there until somebody deletes it, and the page says so (`SAVE_WORDS`, lib/hr/pay-file-text). Answers whether it is there. */
    save: async (work: HrFileWork): Promise<boolean> => {
      let isSaved = false;
      await run(work, false, async (file, mayGoOn) => {
        isSaved = await saveHrFile(file, mayGoOn);
        return null;
      });
      return isSaved;
    },
    /** Only while the person is still on the page: nothing opens over another one. Gives back a picture, and null for everything else. */
    open: (work: HrFileWork): Promise<HrFile | null> =>
      run(work, true, async (file) => {
        if (isPicture(file)) return file;
        await openHrFile(file);
        return null;
      }),
  };
}
