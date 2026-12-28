import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { CommentedRecordType, Prisma, RoleName, type RecordAttachment, type RecordComment } from '@prisma/client';
import { MAX_FILE_BYTES, MAX_FILES, refusedName, refusedType, safeFileName } from '../../common/record-comments/file-rules';
import type { RequestUser } from '../../common/types/request-user';
import { isShopScopedRole } from '../../common/utils/shop-scope';
import { PrismaService } from '../../prisma/prisma.service';
import { participantWhere } from '../approvals/services/approval.service';
import { RecordAccess } from './record-access';
import type { AddCommentDto, CommentDto, FileDto } from './record-comments.dto';

type CommentRow = RecordComment & { attachments: RecordAttachment[] };

const WITH_FILES = { attachments: { orderBy: { createdAt: 'asc' as const } } };

function refuse(code: string, message: string): never {
  throw new BadRequestException({ code, message });
}

/** Whether this person may delete what `authorId` wrote. */
function mayDelete(user: RequestUser, authorId: string): boolean {
  return authorId === user.id || user.role === RoleName.OWNER || user.role === RoleName.ADMIN;
}

export function fileDto(file: RecordAttachment): FileDto {
  const type = file.state === 'READY' ? file.contentType : null;
  return {
    id: file.id,
    key: file.key,
    name: file.fileName,
    size: file.sizeBytes,
    state: file.state,
    preview: type === 'application/pdf' ? 'pdf' : type?.startsWith('image/') ? 'image' : null,
  };
}

@Injectable()
export class RecordCommentsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: RecordAccess,
  ) {}

  async list(user: RequestUser, type: CommentedRecordType, recordId: string): Promise<CommentDto[]> {
    const { companyId } = await this.access.require(user, type, recordId);
    const rows = await this.prisma.recordComment.findMany({
      where: { companyId, recordType: type, recordId },
      include: WITH_FILES,
      orderBy: { createdAt: 'asc' },
    });
    const approval = type === 'MATERIAL_REQUEST' ? await this.approvalComments(user, companyId, recordId) : [];
    const names = await this.names([
      ...rows.flatMap((row) => [row.authorId, row.deletedById]),
      ...approval.map((row) => row.userId),
    ]);
    const all = [
      ...rows.map((row) => this.dto(user, row, names)),
      ...approval.map((row) => ({
        id: row.id,
        source: 'APPROVAL' as const,
        author: { id: row.userId, name: names.get(row.userId) ?? 'Unknown' },
        body: row.comment,
        createdAt: row.createdAt.toISOString(),
        deleted: null,
        canDelete: false,
        files: [],
      })),
    ];
    return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  async add(user: RequestUser, type: CommentedRecordType, recordId: string, dto: AddCommentDto): Promise<CommentDto> {
    const { companyId } = await this.access.require(user, type, recordId);
    const body = dto.body?.trim() || null;
    const files = dto.files ?? [];
    this.check(body, files);

    const sent = await this.sentBefore(user, companyId, type, recordId, dto.key);
    if (sent) return sent;
    const now = Date.now();
    try {
      const row = await this.prisma.recordComment.create({
        data: {
          companyId,
          recordType: type,
          recordId,
          authorId: user.id,
          body,
          key: dto.key,
          // One millisecond apart, so the files keep the order they were chosen in.
          attachments: {
            create: files.map((file, index) => ({
              companyId,
              key: file.key,
              fileName: safeFileName(file.name),
              sizeBytes: file.size,
              createdAt: new Date(now + index),
            })),
          },
        },
        include: WITH_FILES,
      });
      return this.dto(user, row, await this.names([row.authorId]));
    } catch (error) {
      // Two sends at once: the other one made it.
      if (!(error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002')) throw error;
      const other = await this.sentBefore(user, companyId, type, recordId, dto.key);
      if (!other) throw error;
      return other;
    }
  }

  async removeComment(user: RequestUser, type: CommentedRecordType, recordId: string, commentId: string): Promise<CommentDto> {
    const row = await this.find(user, type, recordId, commentId);
    if (row.deletedAt) return this.dto(user, row, await this.names([row.authorId, row.deletedById]));
    if (!mayDelete(user, row.authorId)) throw new ForbiddenException('Only its author or an administrator can delete this comment');
    return this.markDeleted(user, row);
  }

  async removeFile(
    user: RequestUser,
    type: CommentedRecordType,
    recordId: string,
    commentId: string,
    fileId: string,
  ): Promise<CommentDto> {
    const row = await this.find(user, type, recordId, commentId);
    const file = row.attachments.find((item) => item.id === fileId && !item.deletedAt);
    if (!file || row.deletedAt) throw new NotFoundException('File not found');
    if (!mayDelete(user, row.authorId)) throw new ForbiddenException('Only its author or an administrator can delete this file');

    // A file that never arrived leaves nothing behind. One that has arrived since is only marked.
    const removed =
      file.state === 'PENDING'
        ? await this.prisma.recordAttachment.deleteMany({ where: { id: file.id, companyId: row.companyId, state: 'PENDING' } })
        : { count: 0 };
    const at = new Date();
    if (!removed.count) {
      await this.prisma.recordAttachment.updateMany({
        where: { id: file.id, companyId: row.companyId, deletedAt: null },
        data: { deletedAt: at, deletedById: user.id },
      });
    }
    const left = row.attachments.filter((item) => item.id !== fileId);
    if (!row.body && !left.some((item) => !item.deletedAt)) return this.markDeleted(user, row);
    const kept = removed.count ? left : [...left, { ...file, deletedAt: at, deletedById: user.id }];
    return this.dto(user, { ...row, attachments: kept }, await this.names([row.authorId]));
  }

  /** The comment on this record, for someone who may open the record. */
  async find(user: RequestUser, type: CommentedRecordType, recordId: string, commentId: string): Promise<CommentRow> {
    const { companyId } = await this.access.require(user, type, recordId);
    const row = await this.prisma.recordComment.findFirst({
      where: { id: commentId, companyId, recordType: type, recordId },
      include: WITH_FILES,
    });
    if (!row) throw new NotFoundException('Comment not found');
    return row;
  }

  private async markDeleted(user: RequestUser, row: CommentRow): Promise<CommentDto> {
    const data = { deletedAt: new Date(), deletedById: user.id };
    const saved = await this.prisma.recordComment.update({
      where: { id: row.id },
      data: { ...data, attachments: { updateMany: { where: { deletedAt: null }, data } } },
      include: WITH_FILES,
    });
    return this.dto(user, saved, await this.names([saved.authorId, saved.deletedById]));
  }

  private check(body: string | null, files: NonNullable<AddCommentDto['files']>): void {
    if (!body && !files.length) refuse('EMPTY_COMMENT', 'Write something or attach a file.');
    if (files.length > MAX_FILES) refuse('TOO_MANY_FILES', `A comment takes up to ${MAX_FILES} files.`);
    if (new Set(files.map((file) => file.key)).size !== files.length) refuse('DUPLICATE_FILE', 'A file is listed twice.');
    for (const file of files) {
      if (refusedName(safeFileName(file.name))) throw refusedType();
      if (file.size <= 0) refuse('EMPTY_FILE', 'This file is empty.');
      if (file.size > MAX_FILE_BYTES) refuse('FILE_TOO_LARGE', 'A file can be up to 15 MB.');
    }
  }

  /** The comment this key already made. Someone else's key, or another record's, is a conflict. */
  private async sentBefore(
    user: RequestUser,
    companyId: string,
    type: CommentedRecordType,
    recordId: string,
    key: string,
  ): Promise<CommentDto | null> {
    const row = await this.prisma.recordComment.findFirst({ where: { companyId, key }, include: WITH_FILES });
    if (!row) return null;
    if (row.authorId !== user.id || row.recordType !== type || row.recordId !== recordId) {
      throw new ConflictException('This comment was already sent somewhere else');
    }
    return this.dto(user, row, await this.names([row.authorId, row.deletedById]));
  }

  private async approvalComments(user: RequestUser, companyId: string, recordId: string) {
    // As in Approvals: a person tied to a store sees only the requests they sent or were given.
    const participant = isShopScopedRole(user.role) ? user.id : undefined;
    const approvals = await this.prisma.approvalRequest.findMany({
      where: { companyId, approvalType: 'MATERIAL_REQUEST', referenceId: recordId, ...participantWhere(participant) },
      select: { id: true },
    });
    if (!approvals.length) return [];
    return this.prisma.approvalComment.findMany({
      where: { approvalId: { in: approvals.map((approval) => approval.id) } },
      orderBy: { createdAt: 'asc' },
    });
  }

  private async names(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((id): id is string => !!id))];
    const users = wanted.length
      ? await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })
      : [];
    return new Map(users.map((user) => [user.id, user.name]));
  }

  private dto(user: RequestUser, row: CommentRow, names: Map<string, string>): CommentDto {
    const gone = !!row.deletedAt;
    return {
      id: row.id,
      source: 'RECORD',
      author: { id: row.authorId, name: names.get(row.authorId) ?? 'Unknown' },
      body: gone ? null : row.body,
      createdAt: row.createdAt.toISOString(),
      deleted: row.deletedAt ? { at: row.deletedAt.toISOString(), byName: names.get(row.deletedById ?? '') ?? 'Unknown' } : null,
      canDelete: !gone && mayDelete(user, row.authorId),
      files: gone ? [] : row.attachments.filter((file) => !file.deletedAt).map(fileDto),
    };
  }
}
