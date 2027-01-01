import { useQueryClient } from '@tanstack/react-query';
import { useHrFiles, type HrFileWork } from '@/hooks/use-hr-files';
import { fetchHrFile, type HrFileAsked } from '@/lib/hr/fetch-file';
import { PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { lostAs, notHandedOn, PAY_FILE_WORDS } from '@/lib/hr/pay-file-text';

export type PayFileWork = {
  asked: HrFileAsked;
  /** Said when the server gave no reason. */
  failed: string;
  /** Lists and reports are part of a plan that runs. */
  needsPlan?: boolean;
  /** Puts another error in the place of the one that came. Left out: the words of any file without an answer. */
  errorOf?: (error: unknown) => unknown;
};

/**
 * A file of payroll: the server makes it and writes it down, and it goes to the phone's share sheet, or to the app that shows it. Answers why it did
 * not get there, or null, for a window that stays open then, or for a page to say it. Payroll and the change history are read again in any case, as the
 * file can have been written down without reaching this phone.
 */
export function useHrPayFile() {
  const queryClient = useQueryClient();
  const { making, share, open, save } = useHrFiles();
  async function get(handOn: (work: HrFileWork) => Promise<unknown>, { asked, failed, needsPlan = false, errorOf = lostAs(PAY_FILE_WORDS.lost) }: PayFileWork): Promise<string | null> {
    let problem: string | null = PAY_FILE_WORDS.other;
    let isMade = false;
    await handOn({
      failed,
      needsPlan,
      onRefused: (why) => {
        problem = isMade ? notHandedOn(why, failed) : why;
      },
      make: async (mayGoOn) => {
        const file = await fetchHrFile(asked).catch((error: unknown) => {
          throw errorOf(error);
        });
        isMade = true;
        problem = mayGoOn() ? null : PAY_FILE_WORDS.locked;
        return file;
      },
    });
    PAYROLL_CHANGES.forEach((queryKey) => void queryClient.invalidateQueries({ queryKey }));
    return problem;
  }
  return {
    /** Something is on its way: a second file would take the first away. */
    busy: making !== null,
    shareFile: (work: PayFileWork) => get(share, work),
    openFile: (work: PayFileWork) => get(open, work),
    saveFile: async (work: PayFileWork): Promise<string | null> => {
      let isSaved = false;
      const problem = await get(async (one) => {
        isSaved = await save(one);
      }, work);
      return problem ?? (isSaved ? null : PAY_FILE_WORDS.notSaved);
    },
  };
}
