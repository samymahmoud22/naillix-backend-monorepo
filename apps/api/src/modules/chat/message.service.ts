import { SendResult, MessagePage, ReceiptResult, ChatMessage } from './chat-response.dto';
import { createHash } from 'node:crypto';
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { ConversationService, type Visit } from './conversation.service';
import { ChatAttachments } from './chat-attachments.service';
import { ChatEvents } from './chat-events';
import { historyInput, messageView, uploadInput } from './chat.contract';
@Injectable()
export class MessageService {
  constructor(
    private db: PrismaService,
    private access: ConversationService,
    private images: ChatAttachments,
    private events: ChatEvents,
  ) {}
  private async lock(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    id: string,
  ): Promise<Visit> {
    const rows = await tx.$queryRaw<
      { id: string }[]
    >`SELECT id FROM conversations WHERE id=${id}::uuid AND ${actor.id}::uuid IN (patient_id,doctor_id) FOR UPDATE`;
    if (!rows.length) throw new NotFoundException();
    return this.access.require(actor, id, tx);
  }
  async send(
    actor: AuthenticatedUser,
    id: string,
    input: z.output<typeof uploadInput>,
    file?: Express.Multer.File,
  ): Promise<SendResult> {
    await this.access.require(actor, id);
    const digest = createHash('sha256')
      .update(JSON.stringify([input.body ?? null, file?.mimetype ?? null]))
      .update(file?.buffer ?? '')
      .digest('hex');
    const key = file ? await this.images.prepare(actor.id, file) : undefined;
    try {
      const result = await this.db.executeInTransaction(async (tx) => {
        const visit = await this.lock(tx, actor, id);
        const previous = await tx.message.findUnique({
          where: {
            conversationId_senderId_clientMessageId: {
              conversationId: id,
              senderId: actor.id,
              clientMessageId: input.clientMessageId,
            },
          },
        });
        if (previous) {
          if (previous.requestDigest !== digest)
            throw new ConflictException('Message key already used');
          return { message: messageView(previous), replay: true };
        }
        const now = new Date();
        const t = await tx.conversation.update({
          where: { id },
          data: { lastSequence: { increment: 1 }, lastMessageAt: now },
          select: { lastSequence: true },
        });
        if (key) await tx.chatUpload.delete({ where: { objectKey: key } });
        const msg = await tx.message.create({
          data: {
            conversationId: id,
            consultationId: visit.id,
            sequence: t.lastSequence,
            senderId: actor.id,
            body: input.body,
            attachmentUrl: key,
            clientMessageId: input.clientMessageId,
            requestDigest: digest,
            createdAt: now,
          },
        });
        const recipientId = actor.id === visit.doctorId ? visit.patientId : visit.doctorId;
        await tx.chatEvent.createMany({
          data: ['message.created', 'message.unread', 'conversation.updated'].map((kind) => ({
            messageId: msg.id,
            recipientId,
            kind,
          })),
        });
        return { message: messageView(msg), replay: false };
      });
      if (!result.replay)
        this.events.committed.next({
          conversationId: id,
          messageId: result.message.id,
          event: 'message:created',
        });
      return result;
    } finally {
      if (key) await this.images.discard(key).catch(() => undefined);
    }
  }
  async history(
    actor: AuthenticatedUser,
    id: string,
    q: z.output<typeof historyInput>,
  ): Promise<MessagePage> {
    return this.db.$transaction(async (tx) => {
      await this.access.require(actor, id, tx);
      const cursor = q.before ?? q.after;
      const at = cursor
        ? await tx.message.findFirst({
            where: { id: cursor, conversationId: id },
            select: { sequence: true },
          })
        : null;
      if (cursor && !at) throw new NotFoundException();
      const rows = await tx.message.findMany({
        where: {
          conversationId: id,
          sequence: at ? (q.after ? { gt: at.sequence } : { lt: at.sequence }) : undefined,
        },
        take: q.limit + 1,
        orderBy: { sequence: q.after ? 'asc' : 'desc' },
      });
      const items = rows.slice(0, q.limit).map(messageView);
      if (!q.after) items.reverse();
      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'chat.history',
          targetType: 'conversation',
          targetId: id,
        },
      });
      return { items, hasMore: rows.length > q.limit };
    });
  }
  async receipt(
    actor: AuthenticatedUser,
    id: string,
    messageId: string,
    read: boolean,
  ): Promise<ReceiptResult> {
    const result = await this.db.executeInTransaction(async (tx) => {
      await this.lock(tx, actor, id);
      const at = await tx.message.findFirst({
        where: { id: messageId, conversationId: id, senderId: { not: actor.id } },
      });
      if (!at) throw new NotFoundException();
      const where = { conversationId: id, senderId: at.senderId, sequence: { lte: at.sequence } };
      const now = new Date();
      const delivered = await tx.message.updateMany({
        where: { ...where, deliveredAt: null },
        data: { deliveredAt: now },
      });
      const count = read
        ? (
            await tx.message.updateMany({
              where: { ...where, isRead: false },
              data: { isRead: true, readAt: now },
            })
          ).count
        : delivered.count;
      return { through: at.sequence, changed: count };
    });
    if (result.changed)
      this.events.committed.next({
        conversationId: id,
        messageId,
        event: read ? 'message:read' : 'message:delivered',
      });
    return result;
  }
  async get(actor: AuthenticatedUser, id: string, messageId: string): Promise<ChatMessage> {
    await this.access.require(actor, id);
    const msg = await this.db.message.findFirst({ where: { id: messageId, conversationId: id } });
    if (!msg) throw new NotFoundException();
    return messageView(msg);
  }
}
