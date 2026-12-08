import { BadRequestException, Injectable } from '@nestjs/common';
import { StorageService } from './storage.service';

export const AVATAR_OBJECT_STORAGE_PORT = Symbol('AVATAR_OBJECT_STORAGE_PORT');

export interface AvatarMetadataInput {
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
}

export interface ValidatedAvatarObject {
  avatarUrl: string;
}

export interface UploadedAvatarResult {
  storageKey: string;
  mimeType: string;
  sizeBytes: number;
  presignedUrl: string;
  expiresInSec: number;
}

/**
 * Storage port consumed by UsersModule, PatientsModule, and DoctorsModule.
 */
export interface IAvatarObjectStoragePort {
  validateAvatarMetadata(
    userId: string,
    input: AvatarMetadataInput,
  ): Promise<ValidatedAvatarObject>;
  uploadAvatar(
    userId: string,
    buffer: Buffer,
    claimedMimeType?: string,
  ): Promise<UploadedAvatarResult>;
  getAvatarReadUrl(
    userId: string,
    storageKey: string,
  ): Promise<{ url: string; expiresInSec: number }>;
  deleteAvatar(storageKey: string): Promise<void>;
}

const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES = 10 * 1024 * 1024; // 10 MB

@Injectable()
export class S3AvatarStorageAdapter implements IAvatarObjectStoragePort {
  constructor(private readonly storageService: StorageService) {}

  validateAvatarMetadata(
    userId: string,
    input: AvatarMetadataInput,
  ): Promise<ValidatedAvatarObject> {
    if (!ALLOWED_AVATAR_MIME_TYPES.has(input.mimeType)) {
      return Promise.reject(new BadRequestException('Avatar must be a JPEG, PNG, or WebP image'));
    }

    if (input.fileSizeBytes <= 0 || input.fileSizeBytes > MAX_AVATAR_BYTES) {
      return Promise.reject(
        new BadRequestException('Avatar file size must be between 1 byte and 10 MB'),
      );
    }

    const sanitizedKey = input.storageKey.trim();
    if (
      sanitizedKey.includes('..') ||
      sanitizedKey.startsWith('http://') ||
      sanitizedKey.startsWith('https://') ||
      !sanitizedKey.startsWith(`avatars/${userId}/`)
    ) {
      return Promise.reject(
        new BadRequestException(
          'Avatar storageKey must be a valid private object key scoped to your user ID',
        ),
      );
    }

    return Promise.resolve({
      avatarUrl: sanitizedKey,
    });
  }

  async uploadAvatar(
    userId: string,
    buffer: Buffer,
    claimedMimeType?: string,
  ): Promise<UploadedAvatarResult> {
    const uploaded = await this.storageService.uploadPrivateImage({
      userId,
      folder: 'avatars',
      buffer,
      claimedMimeType,
      maxSizeBytes: MAX_AVATAR_BYTES,
    });

    const presigned = await this.storageService.getPresignedDownloadUrl(
      uploaded.storageKey,
      userId,
      { expectedFolder: 'avatars' },
    );

    return {
      storageKey: uploaded.storageKey,
      mimeType: uploaded.mimeType,
      sizeBytes: uploaded.sizeBytes,
      presignedUrl: presigned.url,
      expiresInSec: presigned.expiresInSec,
    };
  }

  async getAvatarReadUrl(
    userId: string,
    storageKey: string,
  ): Promise<{ url: string; expiresInSec: number }> {
    const presigned = await this.storageService.getPresignedDownloadUrl(storageKey, userId, {
      expectedFolder: 'avatars',
      skipOwnershipCheck: true, // Public doctor cards or authorized viewers can resolve avatar URLs cleanly
    });
    return { url: presigned.url, expiresInSec: presigned.expiresInSec };
  }

  async deleteAvatar(storageKey: string): Promise<void> {
    await this.storageService.deleteObject(storageKey);
  }
}
