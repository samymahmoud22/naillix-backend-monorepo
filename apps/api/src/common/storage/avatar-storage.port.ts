import { BadRequestException, Injectable } from '@nestjs/common';

export const AVATAR_OBJECT_STORAGE_PORT = Symbol('AVATAR_OBJECT_STORAGE_PORT');

export interface AvatarMetadataInput {
  storageKey: string;
  mimeType: string;
  fileSizeBytes: number;
}

export interface ValidatedAvatarObject {
  avatarUrl: string;
}

/**
 * Interface boundary for private object storage (S3/MinIO) deferred to Phase 05.
 */
export interface IAvatarObjectStoragePort {
  validateAvatarMetadata(
    userId: string,
    input: AvatarMetadataInput,
  ): Promise<ValidatedAvatarObject>;
}

const ALLOWED_AVATAR_MIME_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
const MAX_AVATAR_BYTES = 10 * 1024 * 1024; // 10 MB per Figma upload constraints

@Injectable()
export class DeferredAvatarStorageAdapter implements IAvatarObjectStoragePort {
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
}
