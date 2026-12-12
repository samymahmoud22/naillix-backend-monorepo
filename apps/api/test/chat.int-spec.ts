import sharp from 'sharp';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { Test, TestingModule } from '@nestjs/testing';
import { AppModule } from '../src/app.module';
import { ConversationService } from '../src/modules/chat/conversation.service';
import { MessageService } from '../src/modules/chat/message.service';
import { ChatAttachments } from '../src/modules/chat/chat-attachments.service';
import { StorageService } from '../src/common/storage/storage.service';
import { chatFixture, chatIsolation } from './chat-fixture';
describe('Committed chat state', () => {
  let app: TestingModule,
    f: Awaited<ReturnType<typeof chatFixture>>,
    conversations: ConversationService,
    messages: MessageService,
    id: string;
  beforeAll(async () => {
    chatIsolation();
    app = await Test.createTestingModule({ imports: [AppModule] }).compile();
    f = await chatFixture(app);
    conversations = app.get(ConversationService);
    messages = app.get(MessageService);
    id = (await conversations.open(f.patient.actor, f.visit.id)).id;
  });
  afterAll(async () => {
    await f?.cleanup();
    await app?.close();
  });
  it('serializes competing writers, retries and domain events', async () => {
    const input = { clientMessageId: randomUUID(), body: 'Synthetic' };
    const all = await Promise.all(
      [input, input, { ...input, clientMessageId: randomUUID() }].map((p) =>
        messages.send(f.patient.actor, id, p),
      ),
    );
    expect(all.filter((x) => x.replay)).toHaveLength(1);
    expect(new Set(all.map((x) => x.message.sequence))).toEqual(new Set([1, 2]));
    expect(await f.db.chatEvent.count({ where: { message: { conversationId: id } } })).toBe(6);
    await expect(
      messages.send(f.patient.actor, id, { ...input, body: 'Changed' }),
    ).rejects.toThrow();
    const page = await messages.history(f.doctor.actor, id, { limit: 1 });
    expect(page.items[0].sequence).toBe(2);
    expect(page.hasMore).toBe(true);
    const prev = await messages.history(f.doctor.actor, id, { limit: 1, before: page.items[0].id });
    expect(prev.items[0].sequence).toBe(1);
    await Promise.all(
      [page, prev].map((p) => messages.receipt(f.doctor.actor, id, p.items[0].id, true)),
    );
    expect((await conversations.detail(f.doctor.actor, id)).unread).toBe(0);
  });
  it('rejects nonmember senders and reassignment even on direct database writes', async () => {
    await expect(
      f.db.message.create({
        data: {
          conversationId: id,
          senderId: f.outsider.actor.id,
          sequence: 1000,
          body: 'Synthetic',
        },
      }),
    ).rejects.toThrow();
    await expect(
      f.db.conversation.update({ where: { id }, data: { patientId: f.outsider.actor.id } }),
    ).rejects.toThrow();
  });
  it('protects history and receipt cursors across distinct patient and doctor pairs', async () => {
    const second = await chatFixture(app);
    try {
      const other = await conversations.open(second.patient.actor, second.visit.id);
      const created = await messages.send(second.patient.actor, other.id, {
        clientMessageId: randomUUID(),
        body: 'Synthetic',
      });
      await expect(conversations.open(f.doctor.actor, second.visit.id)).rejects.toThrow();
      await expect(messages.history(f.patient.actor, other.id, { limit: 1 })).rejects.toThrow();
      await expect(
        messages.history(f.patient.actor, id, { after: created.message.id, limit: 1 }),
      ).rejects.toThrow();
      await expect(
        messages.receipt(f.doctor.actor, id, created.message.id, true),
      ).rejects.toThrow();
      await expect(
        app.get(ChatAttachments).download(f.doctor.actor, id, created.message.id),
      ).rejects.toThrow();
    } finally {
      await second.cleanup();
    }
  });
  it('removes the private object after a storage acknowledgement is lost', async () => {
    const storage = app.get(StorageService),
      upload = storage.uploadPrivateImage.bind(storage);
    let uploadedKey = '';
    jest.spyOn(storage, 'uploadPrivateImage').mockImplementationOnce(async (input) => {
      uploadedKey = (await upload(input)).storageKey;
      throw Error('Synthetic lost acknowledgement');
    });
    const bytes = await sharp({ create: { width: 8, height: 8, channels: 3, background: 'white' } })
      .png()
      .toBuffer();
    await expect(
      app.get(ChatAttachments).prepare(f.patient.actor.id, {
        buffer: bytes,
        size: bytes.length,
        mimetype: 'image/png',
      } as Express.Multer.File),
    ).rejects.toThrow();
    expect(uploadedKey).toMatch(/^chat\//);
    expect(await storage.objectExists(uploadedKey)).toBe(false);
    expect(await f.db.chatUpload.findUnique({ where: { objectKey: uploadedKey } })).toBeNull();
  });
  it('bounds follow-up by an authenticated completion time and the configured interval', async () => {
    const cfg = app.get(ConfigService),
      where = { id: f.visit.id };
    const old = cfg.get<number>('CHAT_FOLLOWUP_MINUTES');
    try {
      await f.db.consultation.update({
        where,
        data: { status: 'completed', completedAt: new Date(Date.now() - 60000) },
      });
      await expect(conversations.require(f.patient.actor, id)).rejects.toThrow();
      cfg.set('CHAT_FOLLOWUP_MINUTES', 5);
      expect((await conversations.require(f.patient.actor, id)).id).toBe(f.visit.id);
      await f.db.consultation.update({
        where,
        data: { completedAt: new Date(Date.now() - 6 * 60000) },
      });
      await expect(conversations.require(f.patient.actor, id)).rejects.toThrow();
    } finally {
      cfg.set('CHAT_FOLLOWUP_MINUTES', old);
      await f.db.consultation.update({ where, data: { status: 'scheduled', completedAt: null } });
    }
  });
  it('requires current payment, both accounts, verification and an active consultation', async () => {
    const db = f.db,
      p = await db.payment.findFirstOrThrow({ where: { entityId: f.visit.id } });
    const deny = (): Promise<void> =>
      expect(conversations.require(f.patient.actor, id)).rejects.toThrow();
    for (const status of ['pending_payment', 'pending', 'canceled', 'completed'] as const) {
      await db.consultation.update({ where: { id: f.visit.id }, data: { status } });
      await deny();
    }
    await db.consultation.update({ where: { id: f.visit.id }, data: { status: 'scheduled' } });
    await db.payment.update({ where: { id: p.id }, data: { refundedAmountEgp: 1 } });
    await deny();
    await db.payment.update({ where: { id: p.id }, data: { refundedAmountEgp: 0 } });
    await db.doctorProfile.update({
      where: { userId: f.doctor.actor.id },
      data: { verificationStatus: 'pending' },
    });
    await deny();
    await db.doctorProfile.update({
      where: { userId: f.doctor.actor.id },
      data: { verificationStatus: 'verified' },
    });
    await db.subscription.updateMany({
      where: { userId: f.doctor.actor.id },
      data: { currentPeriodEnd: new Date() },
    });
    await deny();
  });
  it('reconciles abandoned reservations and retains a reservation when deletion fails', async () => {
    const key = 'chat/' + f.patient.actor.id + '/' + randomUUID() + '.png',
      storage = app.get(StorageService),
      images = app.get(ChatAttachments);
    await f.db.chatUpload.create({ data: { objectKey: key, expiresAt: new Date(0) } });
    jest.spyOn(storage, 'deleteObject').mockRejectedValueOnce(Error('Synthetic interruption'));
    await expect(images.discard(key)).rejects.toThrow();
    expect(await f.db.chatUpload.findUnique({ where: { objectKey: key } })).toBeTruthy();
    await images.sweep();
    expect(await f.db.chatUpload.findUnique({ where: { objectKey: key } })).toBeNull();
  });
});
