/** What the team says about a record, with its files (lib/comments). The same for every kind of record: the address of one of them stands for all. */
import { list, moment, one, text, z, type Answer } from './shape';

const PATH = '/goods-receipts/:id/comments';

const file = z.object({ id: text, key: text, name: text, size: z.nullable(z.number()), state: text, preview: z.nullable(text) });
const said = { id: text, source: text, author: z.object({ id: text, name: text }), body: z.nullable(text), createdAt: moment, canDelete: z.boolean(), files: z.array(file) };

export const commentList = list('comment.list', PATH, z.object({ ...said, deleted: z.nullable(z.object({ at: moment, byName: text })) }), 'whole');
export const commentCreate = one('comment.create', 'POST', PATH, z.object(said));

export type CommentAnswer = Answer<typeof commentList>;
