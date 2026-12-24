import { useState } from 'react';
import { useNotice, useNoticePerson } from '@/hooks/use-hr-notice';
import { formatDay } from '../data/dates';
import { NoticeAnswer, NoticeBankAnswer } from '../notice/NoticeAnswers';
import { PaperDialog } from '../notice/NoticeDialogs';
import { companyToday } from '../payroll/payroll-format';
import { Button, Card, CardTitle, LoadProblem } from '../ui/basics';

/** What one employee answered to the privacy notice, and "Signed on paper" for people without the app. */
export function NoticeCard({ employeeId, canChange }: { employeeId: string; canChange: boolean }) {
  const person = useNoticePerson(employeeId, true);
  const notice = useNotice();
  const [signing, setSigning] = useState(false);
  if (person.isLoadingError) return <LoadProblem what="answer to the privacy notice" error={person.error} onRetry={() => void person.refetch()} />;
  if (!person.data) return null;
  const versions = notice.data ? [notice.data.coming, notice.data.current, ...notice.data.earlier].filter((entry) => entry !== null) : [];
  const row = 'flex flex-wrap items-start justify-between gap-4 border-t border-hr-pressed px-4 py-3';
  return (
    <Card>
      <CardTitle action={canChange && versions.length > 0 && <Button look="secondary" size="small" onClick={() => setSigning(true)}>Signed on paper</Button>}>Privacy notice</CardTitle>
      <dl>
        <div className={row}><dt className="hr-sub text-hr-muted">Notice{notice.data?.current && ` of ${formatDay(notice.data.current.from)}`}</dt><dd><NoticeAnswer person={person.data} /></dd></div>
        <div className={row}><dt className="hr-sub text-hr-muted">Bank account</dt><dd><NoticeBankAnswer person={person.data} /></dd></div>
      </dl>
      {signing && <PaperDialog person={person.data} versions={versions} today={companyToday()} onClose={() => setSigning(false)} />}
    </Card>
  );
}
