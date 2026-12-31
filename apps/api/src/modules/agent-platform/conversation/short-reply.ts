import type { OutboundReply } from '../channels/channel-adapter.interface';

/**
 * A reply as it is sent on WhatsApp: read on a phone, with buttons under it. The draft's summary is written for every place it is
 * shown in (the app's card, the task list), so what a chat does not need is taken out here, in one place, for every kind of draft:
 * a second heading, how to approve when there is a button for it, today's date, and what is missing when the question below asks it.
 */
export function shortReply<T extends OutboundReply>(reply: T, today: string): T {
  const buttons = [...(reply.buttons ?? []), ...(reply.list?.rows ?? [])].map((b) => b.id);
  let body = reply.body.replace(/📋 \*Draft #(\d+)[^\n]*\*\n([^\n*]*)\*([^\n*]+)\*/g, (_, n: string, icon: string, title: string) => `${icon}*${title.trim()} #${n}*`);
  // After a change the draft comes without that heading. Its number is what an "ok" is matched to.
  const waiting = buttons.map((id) => /^(?:approve|fill|edit|cancel) #(\d+)$/.exec(id)?.[1]).find(Boolean);
  if (waiting && !body.includes(`#${waiting}`)) body = body.replace(/\*([^*\n]*draft)\*/i, `*$1 #${waiting}*`);
  if (buttons.some((id) => id.startsWith('approve #'))) body = body.replace(/^Reply \*approve\*[^\n]*$/gm, '').replace(/^Tap \*✅ Approve\*[^\n]*$/gm, '');
  body = body.replace(new RegExp(`^(?:Date|(?:Order|Invoice|Transfer|Receipt) date): ${today}\\n`, 'gm'), '');
  // One question at a time, with its answers to tap: the list of all that is open says the same thing twice.
  if (/^👉 /m.test(body)) body = body.replace(/⚠️ Fix these before approving:\n(?:• [^\n]*\n?)+/g, '');
  body = body.replace(/\n{3,}/g, '\n\n').trim();
  return body && body !== reply.body ? { ...reply, body } : reply;
}

/** "Sure! I'll help you create an invoice for 20 pieces. First, I need to know which customer." says nothing before its question. */
export function withoutOpening(text: string): string {
  const out = text.replace(/^(?:(?:sure|certainly|great|of course|absolutely|okay|ok|got it)[!,.]*\s+)?(?:I(?:['’]ll| will| can| would be (?:happy|glad) to)\s+(?:help you|assist|create|draft|make|prepare)[^.!?\n]*[.!]\s+)(?=\S)/i, '');
  return out.charAt(0).toUpperCase() + out.slice(1);
}
