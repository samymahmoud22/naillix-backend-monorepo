import { ImageDownload } from './chat-response.dto';
import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService } from '../../common/storage/storage.service';
import {
  MALWARE_SCANNER_PORT,
  type IMalwareScannerPort,
} from '../../common/storage/malware-scanner.port';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { EnvConfig } from '../../common/config/env.validation';
import { ConversationService } from './conversation.service';
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
@Injectable()
export class ChatAttachments implements OnModuleInit, OnModuleDestroy {
  private timer?: NodeJS.Timeout;
  private sweeping = false;
  constructor(
    private db: PrismaService,
    private storage: StorageService,
    @Inject(MALWARE_SCANNER_PORT) private scanner: IMalwareScannerPort,
    private access: ConversationService,
    private cfg: ConfigService<EnvConfig, true>,
  ) {}
  onModuleInit(): void {
    this.timer = setInterval(() => {
      if (this.sweeping) return;
      this.sweeping = true;
      void this.sweep()
        .catch(() => undefined)
        .finally(() => {
          this.sweeping = false;
        });
    }, 60000);
    this.timer.unref();
  }
  onModuleDestroy(): void {
    clearInterval(this.timer);
  }
  async prepare(owner: string, file: Express.Multer.File): Promise<string> {
    const mime = this.storage.detectImageMagicBytes(file.buffer);
    if (file.size > MAX_IMAGE_BYTES || !mime || mime !== file.mimetype)
      throw new BadRequestException('Invalid image');
    if ((await this.scanner.scanBuffer(file.buffer, mime)).status === 'infected')
      throw new BadRequestException('Image rejected');
    const objectId = randomUUID(),
      ext = mime === 'image/jpeg' ? 'jpg' : mime.slice(6);
    const key = 'chat/' + owner + '/' + objectId + '.' + ext;
    await this.db.chatUpload.create({
      data: { objectKey: key, expiresAt: new Date(Date.now() + 3600000) },
    });
    try {
      await this.storage.uploadPrivateImage({
        folder: 'chat',
        userId: owner,
        objectId,
        buffer: file.buffer,
        claimedMimeType: mime,
        maxSizeBytes: MAX_IMAGE_BYTES,
      });
      return key;
    } catch (e) {
      await this.discard(key).catch(() => undefined);
      throw e;
    }
  }
  async discard(key: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const lease = await tx.$queryRaw<
        { object_key: string }[]
      >`SELECT object_key FROM chat_uploads WHERE object_key=${key} FOR UPDATE`;
      if (!lease.length) return;
      this.storage.validateObjectKeySyntax(key, 'chat');
      await this.storage.deleteObject(key);
      await tx.chatUpload.delete({ where: { objectKey: key } });
    });
  }
  async sweep(): Promise<void> {
    const rows = await this.db.chatUpload.findMany({
      where: { expiresAt: { lte: new Date() } },
      take: 50,
      orderBy: { expiresAt: 'asc' },
    });
    for (const row of rows) {
      try {
        await this.discard(row.objectKey);
      } catch {
        await this.db.chatUpload.updateMany({
          where: { objectKey: row.objectKey },
          data: { expiresAt: new Date(Date.now() + 60000) },
        });
      }
    }
  }
  async download(actor: AuthenticatedUser, id: string, messageId: string): Promise<ImageDownload> {
    await this.access.require(actor, id);
    const m = await this.db.message.findFirst({
      where: { id: messageId, conversationId: id },
      select: { senderId: true, attachmentUrl: true },
    });
    if (!m?.attachmentUrl?.startsWith('chat/')) throw new NotFoundException();
    const { url, expiresInSec } = await this.storage.getPresignedDownloadUrl(
      m.attachmentUrl,
      m.senderId,
      {
        ttlSec: this.cfg.get('CHAT_DOWNLOAD_SECONDS', { infer: true }),
        expectedFolder: 'chat',
        forceAttachment: true,
      },
    );
    await this.db.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'chat.image_download',
        targetType: 'message',
        targetId: messageId,
      },
    });
    return { url, expiresInSec };
  }
}
