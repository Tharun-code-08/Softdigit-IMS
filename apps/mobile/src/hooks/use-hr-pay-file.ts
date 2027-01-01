import { useQueryClient } from '@tanstack/react-query';
import { useHrFiles } from '@/hooks/use-hr-files';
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
 * A file of payroll for a window that stays open while there is none: the server makes it and writes it down, and it goes to the phone's
 * share sheet. Answers why it was not shared, or null. Payroll and the change history are read again in any case, as the file can have been
 * written down without reaching this phone.
 */
export function useHrPayFile() {
  const queryClient = useQueryClient();
  const { share } = useHrFiles();
  async function shareFile({ asked, failed, needsPlan = false, errorOf = lostAs(PAY_FILE_WORDS.lost) }: PayFileWork): Promise<string | null> {
    let problem: string | null = PAY_FILE_WORDS.other;
    let isMade = false;
    await share({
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
  return { shareFile };
}
