import { useState, type ReactNode } from 'react';
import type { UseMutationResult } from '@tanstack/react-query';
import { showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode } from '@/lib/api-error';
import { NO_PROBLEM, saveProblem } from '../../roster/save-problem';
import { Banner, Button } from '../../ui/basics';
import { CancelButton, Modal } from '../../ui/dialogs';

type Sending<Answer> = {
  /** What is said once it is saved. */
  done: string | ((answer: Answer) => string);
  /** The fields on the screen, for a refusal that names one of them. */
  fields?: readonly string[];
  /** What is wrong already, by field: then nothing is sent. */
  wrong?: Record<string, string>;
};

/** Sends one change and shows what stopped it. */
export function useSetupForm<Input, Answer>({ mutateAsync, isPending }: Pick<UseMutationResult<Answer, Error, Input>, 'mutateAsync' | 'isPending'>, onClose: () => void) {
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [isOld, setIsOld] = useState(false);

  /** Answers the refusal, when there was one. */
  async function submit(input: Input, { done, fields = [], wrong = {} }: Sending<Answer>): Promise<unknown> {
    setProblem({ fields: wrong, window: '' });
    if (Object.keys(wrong).length > 0) return undefined;
    try {
      const answer = await mutateAsync(input);
      showActionSuccess({ message: typeof done === 'string' ? done : done(answer) });
      onClose();
      return undefined;
    } catch (err: unknown) {
      setIsOld(getApiErrorCode(err) === 'CHANGED_MEANWHILE');
      setProblem(saveProblem(err, fields));
      return err;
    }
  }
  return { busy: isPending, problem, isOld, submit, clear: () => setProblem(NO_PROBLEM) };
}

type SetupWindowProps = {
  title: string;
  subtitle?: string;
  form: Pick<ReturnType<typeof useSetupForm>, 'busy' | 'problem' | 'isOld'>;
  save?: string;
  saving?: string;
  danger?: boolean;
  isReady?: boolean;
  onClose: () => void;
  onSubmit: () => void;
  children?: ReactNode;
  /** Under the sentence that says why it was refused. */
  more?: ReactNode;
};

export function SetupWindow({ title, subtitle, form: { busy, problem, isOld }, save = 'Save', saving = 'Saving', danger, isReady = true, onClose, onSubmit, children, more }: SetupWindowProps) {
  return (
    <Modal
      title={title}
      subtitle={subtitle}
      busy={busy}
      onClose={onClose}
      onSubmit={onSubmit}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" look={danger ? 'danger' : 'primary'} disabled={!isReady || isOld} busy={busy && saving}>{save}</Button></>}
    >
      {children}
      {problem.window && <Banner tone="danger" title={problem.window} message={isOld ? 'Close this window to see the change, then open it again.' : undefined} />}
      {more}
    </Modal>
  );
}
