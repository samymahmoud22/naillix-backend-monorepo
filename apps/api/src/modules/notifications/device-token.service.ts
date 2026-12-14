import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { DevicePlatform } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { SessionClientMeta } from '../auth/token-session.service';
import type { PushTargetDevice } from './notification-providers.ports';

export interface SafeDeviceView {
  id: string;
  platform: DevicePlatform;
  deviceLabel: string | null;
  tokenPreview: string;
  isActive: boolean;
  lastSeenAt: Date;
  createdAt: Date;
}

@Injectable()
export class DeviceTokenService {
  private readonly encKey: Buffer;

  constructor(
    private readonly prisma: PrismaService,
    configService: ConfigService<EnvConfig, true>,
  ) {
    const rawSecret =
      configService.get('DATA_ENCRYPTION_KEY', { infer: true }) ||
      configService.get('JWT_ACCESS_SECRET', { infer: true }) ||
      'naillix-local-dev-device-token-key-fallback';
    this.encKey = createHash('sha256').update(rawSecret).digest();
  }

  async registerOrRotateDevice(
    actor: AuthenticatedUser,
    input: {
      token: string;
      platform: DevicePlatform;
      deviceLabel?: string;
      previousToken?: string;
    },
    meta: SessionClientMeta,
  ): Promise<SafeDeviceView> {
    const cleanToken = input.token.trim();
    if (cleanToken.length < 16 || cleanToken.length > 512) {
      throw new BadRequestException('Invalid push registration token length');
    }

    const tokenHash = this.hashToken(cleanToken);
    const tokenEncrypted = this.encryptToken(cleanToken);
    const tokenPreview = this.maskToken(cleanToken);
    const now = new Date();

    const device = await this.prisma.executeInTransaction(async (tx) => {
      if (input.previousToken) {
        const prevHash = this.hashToken(input.previousToken.trim());
        if (prevHash !== tokenHash) {
          const prev = await tx.deviceRegistration.findUnique({
            where: { tokenHash: prevHash },
            select: { id: true, userId: true },
          });
          if (prev && prev.userId !== actor.id) {
            throw new ForbiddenException('Cannot rotate a device token owned by another account');
          }
          if (prev) {
            await tx.deviceRegistration.update({
              where: { id: prev.id },
              data: {
                isActive: false,
                revokedAt: now,
                invalidatedReason: 'rotated',
              },
            });
          }
        }
      }

      // Atomic ownership transfer on account switch: unique tokenHash guarantees single active owner
      const saved = await tx.deviceRegistration.upsert({
        where: { tokenHash },
        create: {
          userId: actor.id,
          sessionId: actor.sessionId,
          tokenHash,
          tokenEncrypted,
          tokenPreview,
          platform: input.platform,
          deviceLabel: input.deviceLabel?.trim() || null,
          isActive: true,
          lastSeenAt: now,
          revokedAt: null,
          invalidatedReason: null,
        },
        update: {
          userId: actor.id,
          sessionId: actor.sessionId,
          tokenEncrypted,
          tokenPreview,
          platform: input.platform,
          deviceLabel: input.deviceLabel?.trim() || null,
          isActive: true,
          lastSeenAt: now,
          revokedAt: null,
          invalidatedReason: null,
        },
        select: {
          id: true,
          platform: true,
          deviceLabel: true,
          tokenPreview: true,
          isActive: true,
          lastSeenAt: true,
          createdAt: true,
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: input.previousToken
            ? 'notifications.device_rotated'
            : 'notifications.device_registered',
          targetType: 'device_registration',
          targetId: saved.id,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
          metadata: {
            platform: input.platform,
            rotated: Boolean(input.previousToken),
          },
        },
      });

      return saved;
    });

    return device;
  }

  async listMyDevices(actor: AuthenticatedUser): Promise<SafeDeviceView[]> {
    return this.prisma.deviceRegistration.findMany({
      where: { userId: actor.id, isActive: true },
      orderBy: { lastSeenAt: 'desc' },
      select: {
        id: true,
        platform: true,
        deviceLabel: true,
        tokenPreview: true,
        isActive: true,
        lastSeenAt: true,
        createdAt: true,
      },
    });
  }

  async deregisterDevice(
    actor: AuthenticatedUser,
    deviceId: string,
    meta: SessionClientMeta,
  ): Promise<{ deregistered: boolean }> {
    const existing = await this.prisma.deviceRegistration.findUnique({
      where: { id: deviceId },
      select: { id: true, userId: true, isActive: true },
    });

    if (!existing) {
      throw new NotFoundException('Device registration not found');
    }
    if (existing.userId !== actor.id) {
      throw new ForbiddenException('You do not have permission to remove this device');
    }

    await this.prisma.executeInTransaction(async (tx) => {
      await tx.deviceRegistration.update({
        where: { id: deviceId },
        data: {
          isActive: false,
          revokedAt: new Date(),
          invalidatedReason: 'user_deregistered',
        },
      });

      await tx.auditLog.create({
        data: {
          actorId: actor.id,
          actorRole: actor.role,
          action: 'notifications.device_deregistered',
          targetType: 'device_registration',
          targetId: deviceId,
          ipAddress: meta.ipAddress?.slice(0, 45) ?? null,
        },
      });
    });

    return { deregistered: true };
  }

  async deregisterSessionDevices(userId: string, sessionId: string): Promise<number> {
    const res = await this.prisma.deviceRegistration.updateMany({
      where: { userId, sessionId, isActive: true },
      data: {
        isActive: false,
        revokedAt: new Date(),
        invalidatedReason: 'session_logout',
      },
    });
    return res.count;
  }

  async deregisterAllUserDevices(userId: string, reason = 'logout_all'): Promise<number> {
    const res = await this.prisma.deviceRegistration.updateMany({
      where: { userId, isActive: true },
      data: {
        isActive: false,
        revokedAt: new Date(),
        invalidatedReason: reason,
      },
    });
    return res.count;
  }

  async invalidateDeviceToken(deviceId: string, reason: string): Promise<void> {
    await this.prisma.deviceRegistration.updateMany({
      where: { id: deviceId, isActive: true },
      data: {
        isActive: false,
        revokedAt: new Date(),
        invalidatedReason: reason.slice(0, 80),
      },
    });
  }

  async getActivePushTargets(userId: string): Promise<PushTargetDevice[]> {
    const rows = await this.prisma.deviceRegistration.findMany({
      where: { userId, isActive: true },
      select: {
        id: true,
        tokenEncrypted: true,
        platform: true,
      },
    });

    const targets: PushTargetDevice[] = [];
    for (const row of rows) {
      try {
        targets.push({
          deviceId: row.id,
          token: this.decryptToken(row.tokenEncrypted),
          platform: row.platform,
        });
      } catch {
        await this.invalidateDeviceToken(row.id, 'decrypt_failed');
      }
    }
    return targets;
  }

  private hashToken(token: string): string {
    return createHash('sha256').update(token).digest('hex');
  }

  private maskToken(token: string): string {
    if (token.length <= 12) return '****';
    return `${token.slice(0, 6)}...${token.slice(-4)}`;
  }

  private encryptToken(plaintext: string): string {
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', this.encKey, iv);
    const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    const tag = cipher.getAuthTag();
    return `${iv.toString('base64')}.${tag.toString('base64')}.${encrypted.toString('base64')}`;
  }

  private decryptToken(payload: string): string {
    const parts = payload.split('.');
    if (parts.length !== 3) throw new Error('Malformed encrypted token');
    const [ivB64, tagB64, dataB64] = parts;
    const decipher = createDecipheriv('aes-256-gcm', this.encKey, Buffer.from(ivB64, 'base64'));
    decipher.setAuthTag(Buffer.from(tagB64, 'base64'));
    const decrypted = Buffer.concat([
      decipher.update(Buffer.from(dataB64, 'base64')),
      decipher.final(),
    ]);
    return decrypted.toString('utf8');
  }
}
