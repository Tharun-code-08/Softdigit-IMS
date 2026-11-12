/** A connection's kind with its article, as a message says it: "a REST", "an SMTP". */
export const aKind = (kind: string) => `${kind === 'SMTP' ? 'an' : 'a'} ${kind}`;
