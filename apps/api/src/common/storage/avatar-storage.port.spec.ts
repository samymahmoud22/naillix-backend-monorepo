import { BadRequestException } from '@nestjs/common';
import { S3AvatarStorageAdapter } from './avatar-storage.port';
import type { StorageService } from './storage.service';

describe('S3AvatarStorageAdapter (unit)', () => {
  const mockStorageService = {
    uploadPrivateImage: jest.fn(),
    getPresignedDownloadUrl: jest.fn(),
    deleteObject: jest.fn(),
  } as unknown as StorageService;
  const adapter = new S3AvatarStorageAdapter(mockStorageService);
  const userId = '11111111-1111-4111-8111-111111111111';

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('accepts valid user-scoped JPEG/PNG/WebP avatar object keys within 10 MB', async () => {
    const result = await adapter.validateAvatarMetadata(userId, {
      storageKey: `avatars/${userId}/profile.jpg`,
      mimeType: 'image/jpeg',
      fileSizeBytes: 512_000,
    });

    expect(result).toEqual({
      avatarUrl: `avatars/${userId}/profile.jpg`,
    });
  });

  it('rejects disallowed MIME types, oversized files, path traversal, and foreign user keys', async () => {
    await expect(
      adapter.validateAvatarMetadata(userId, {
        storageKey: `avatars/${userId}/doc.pdf`,
        mimeType: 'application/pdf',
        fileSizeBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      adapter.validateAvatarMetadata(userId, {
        storageKey: `avatars/${userId}/huge.png`,
        mimeType: 'image/png',
        fileSizeBytes: 11 * 1024 * 1024,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      adapter.validateAvatarMetadata(userId, {
        storageKey: `avatars/${userId}/../other/pic.jpg`,
        mimeType: 'image/jpeg',
        fileSizeBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      adapter.validateAvatarMetadata(userId, {
        storageKey: 'avatars/other-user-id/pic.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      adapter.validateAvatarMetadata(userId, {
        storageKey: 'https://evil.example.com/pic.jpg',
        mimeType: 'image/jpeg',
        fileSizeBytes: 1024,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('delegates avatar upload and presigned URL generation to StorageService', async () => {
    (mockStorageService.uploadPrivateImage as jest.Mock).mockResolvedValueOnce({
      storageKey: `avatars/${userId}/avatar.webp`,
      mimeType: 'image/webp',
      sizeBytes: 2048,
    });
    (mockStorageService.getPresignedDownloadUrl as jest.Mock).mockResolvedValueOnce({
      url: 'http://127.0.0.1:9000/naillix-test-media/avatars/x?X-Amz-Signature=abc',
      expiresInSec: 900,
    });

    const result = await adapter.uploadAvatar(userId, Buffer.from([1, 2, 3]), 'image/webp');
    expect(result).toEqual({
      storageKey: `avatars/${userId}/avatar.webp`,
      mimeType: 'image/webp',
      sizeBytes: 2048,
      presignedUrl: 'http://127.0.0.1:9000/naillix-test-media/avatars/x?X-Amz-Signature=abc',
      expiresInSec: 900,
    });
  });
});
