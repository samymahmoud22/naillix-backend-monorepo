import { BadRequestException } from '@nestjs/common';
import { DeferredAvatarStorageAdapter } from './avatar-storage.port';

describe('DeferredAvatarStorageAdapter (unit)', () => {
  const adapter = new DeferredAvatarStorageAdapter();
  const userId = '11111111-1111-4111-8111-111111111111';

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
});
