import { useState } from 'react';
import type { NoticeText } from '@/hooks/use-hr-notice';
import { Button } from '../ui/basics';
import { Modal } from '../ui/dialogs';
import { Segmented } from '../ui/page';
import { blocksOf } from './notice-text';

const LANGUAGES = ['English', 'Tamil'] as const;

/** Text as the phone app shows it. A place that is still open stands out. */
function Text({ text }: { text: string }) {
  return blocksOf(text).map((block, index) => {
    const parts = block.text.split(/(\[\[[^\]\n]*(?:\]\])?)/);
    const content = parts.map((part, at) => (part.startsWith('[[') ? <mark key={at} className="rounded bg-hr-warning-bg px-1 text-hr-warning">{part}</mark> : part));
    return block.heading ? <h3 key={index} className="hr-headline mt-2 first:mt-0">{content}</h3> : <p key={index} className="hr-body whitespace-pre-line">{content}</p>;
  });
}

/** What a person reads, in the language they choose. */
export function NoticePreview({ title, subtitle, notice, onClose }: { title: string; subtitle: string; notice: NoticeText; onClose: () => void }) {
  const [language, setLanguage] = useState<(typeof LANGUAGES)[number]>('English');
  const tamil = language === 'Tamil';
  return (
    <Modal wide title={title} subtitle={subtitle} onClose={onClose} footer={<Button look="secondary" onClick={onClose}>Close</Button>}>
      {notice.textTamil && <Segmented label="Language" value={language} onChange={setLanguage} options={LANGUAGES} />}
      <article lang={tamil ? 'ta' : 'en'} className="flex flex-col gap-2 rounded-hr-control border border-hr-line p-4">
        <Text text={(tamil && notice.textTamil) || notice.text} />
      </article>
      <section aria-label="Bank account" className="flex flex-col gap-2 rounded-hr-control border border-hr-line p-4">
        <h3 className="hr-headline">Bank account</h3>
        <div lang={tamil ? 'ta' : 'en'} className="flex flex-col gap-2"><Text text={(tamil && notice.bankTextTamil) || notice.bankText} /></div>
        <p className="hr-foot text-hr-muted">The person answers this with yes or no, apart from the notice.</p>
      </section>
      <p className="hr-sub">For questions and complaints: {[notice.contactName, notice.contactReach].filter(Boolean).join(', ') || 'nobody is named yet'}</p>
    </Modal>
  );
}
