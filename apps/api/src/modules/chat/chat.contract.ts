import { ChatMessage } from './chat-response.dto';
import { BadRequestException } from '@nestjs/common';
import { z } from 'zod';
import type { Message } from '@prisma/client';
export const uuid = z.string().uuid();
export const roomInput = z.object({ conversationId: uuid }).strict();
export const openInput = z.object({ consultationId: uuid }).strict();
export const favoriteInput = z.object({ favorite: z.boolean() }).strict();
const body = z
  .string()
  .trim()
  .min(1)
  .max(4000)
  .refine((s) => !s.includes('\0') && !/[?&]x-amz-(signature|credential)=/i.test(s));
export const textInput = z.object({ clientMessageId: uuid, body }).strict();
export const uploadInput = textInput.partial({ body: true });
export const sendInput = roomInput.merge(textInput);
export const cursorInput = z.object({ messageId: uuid }).strict();
export const receiptInput = roomInput.merge(cursorInput);
const limit = z.coerce.number().int().min(1).max(100).default(30);
export const historyInput = z
  .object({ after: uuid.optional(), before: uuid.optional(), limit })
  .strict()
  .refine((v) => !(v.after && v.before));
export const listInput = z
  .object({
    filter: z.enum(['all', 'unread', 'favorites']).default('all'),
    q: z.string().trim().max(100).default(''),
    cursor: z.string().max(128).optional(),
    limit,
  })
  .strict();
export function parse<S extends z.ZodTypeAny>(schema: S, value: unknown): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) throw new BadRequestException('Invalid chat request');
  return result.data as z.output<S>;
}
export function messageView(m: Message): ChatMessage {
  return {
    id: m.id,
    conversationId: m.conversationId,
    clientMessageId: m.clientMessageId,
    senderId: m.senderId,
    sequence: m.sequence,
    body: m.body,
    hasImage: !!m.attachmentUrl?.startsWith('chat/'),
    createdAt: m.createdAt,
    deliveredAt: m.deliveredAt,
    isRead: m.isRead,
    readAt: m.readAt,
  };
}
export type Change = {
  conversationId: string;
  messageId: string;
  event: 'message:created' | 'message:read' | 'message:delivered';
};
