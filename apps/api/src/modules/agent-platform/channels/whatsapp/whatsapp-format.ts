/**
 * The model writes Markdown; WhatsApp has its own marks and shows the rest literally (`**name**` comes out as
 * "*name*" in bold). Only text we send to WhatsApp passes through here: the web chat renders Markdown itself.
 */
export function toWhatsAppText(text: string): string {
  return text
    .replace(/^#{1,6}[ \t]+(.+?)[ \t]*$/gm, (_match, title: string) => `*${title.replace(/\*/g, '')}*`)
    .replace(/\*{2,}(?=\S)([^\n]*?\S)\*{2,}/g, '*$1*')
    .replace(/(?<![A-Za-z0-9_])__(?=\S)([^\n]*?\S)__(?![A-Za-z0-9_])/g, '_$1_')
    .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, '$1 ($2)');
}
