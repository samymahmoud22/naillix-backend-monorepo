import { randomUUID } from 'node:crypto';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import sharp from 'sharp';
import { AppModule } from '../src/app.module';
import { StorageService } from '../src/common/storage/storage.service';

describe('Phase 05 — Private S3/MinIO Storage Integration Suite', () => {
  let moduleRef: TestingModule;
  let storageService: StorageService;
  const uploadedKeysToCleanup: string[] = [];

  beforeAll(async () => {
    process.env.NODE_ENV = 'test';
    moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    storageService = moduleRef.get<StorageService>(StorageService);
    await storageService.onModuleInit();
  });

  afterAll(async () => {
    for (const key of uploadedKeysToCleanup) {
      await storageService.deleteObject(key).catch(() => undefined);
    }
    if (moduleRef) {
      await moduleRef.close();
    }
  });

  it('reports MinIO bucket health as up on TEST_S3_BUCKET', async () => {
    const health = await storageService.checkHealth();
    expect(health.status).toBe('up');
    expect(health.bucket).toBe(process.env.TEST_S3_BUCKET ?? 'naillix-test-media');
    expect(typeof health.latencyMs).toBe('number');
  });

  it('uploads EXIF-tagged JPEG to private bucket, strips EXIF/GPS metadata, blocks anonymous GET, and serves 200 via presigned URL', async () => {
    const ownerUserId = randomUUID();
    const exifTaggedJpeg = await sharp({
      create: { width: 64, height: 64, channels: 3, background: { r: 40, g: 130, b: 190 } },
    })
      .withMetadata({
        exif: {
          IFD0: {
            Make: 'NaillixCamera',
            Model: 'ConfidentialLocationDevice',
            Software: 'PrivateClinicExif',
          },
        },
      })
      .jpeg({ quality: 92 })
      .toBuffer();

    const originalMeta = await sharp(exifTaggedJpeg).metadata();
    expect(originalMeta.exif).toBeDefined();

    const uploaded = await storageService.uploadPrivateImage({
      userId: ownerUserId,
      folder: 'avatars',
      buffer: exifTaggedJpeg,
      claimedMimeType: 'image/jpeg',
    });
    uploadedKeysToCleanup.push(uploaded.storageKey);

    expect(uploaded.storageKey.startsWith(`avatars/${ownerUserId}/`)).toBe(true);
    expect(uploaded.mimeType).toBe('image/jpeg');
    expect(await storageService.objectExists(uploaded.storageKey)).toBe(true);

    // 1. Anonymous unauthenticated direct access to MinIO object URL MUST fail (403 AccessDenied)
    const endpoint = process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000';
    const bucket = process.env.TEST_S3_BUCKET ?? 'naillix-test-media';
    const directAnonymousRes = await fetch(`${endpoint}/${bucket}/${uploaded.storageKey}`);
    expect(directAnonymousRes.status).toBe(403);

    // 2. Presigned URL returns 200 and the downloaded JPEG has zero EXIF metadata
    const presigned = await storageService.getPresignedDownloadUrl(
      uploaded.storageKey,
      ownerUserId,
      {
        expectedFolder: 'avatars',
        ttlSec: 60,
      },
    );
    const signedRes = await fetch(presigned.url);
    expect(signedRes.status).toBe(200);
    const downloadedBuf = Buffer.from(await signedRes.arrayBuffer());
    const downloadedMeta = await sharp(downloadedBuf).metadata();
    expect(downloadedMeta.exif).toBeUndefined();
    expect(downloadedMeta.width).toBe(64);
    expect(downloadedMeta.height).toBe(64);
  });

  it('rejects expired presigned GET URLs with 403 and blocks cross-user presigned requests', async () => {
    const userA = randomUUID();
    const userB = randomUUID();

    const pngBuf = await sharp({
      create: {
        width: 24,
        height: 24,
        channels: 4,
        background: { r: 10, g: 200, b: 100, alpha: 1 },
      },
    })
      .png()
      .toBuffer();

    const uploaded = await storageService.uploadPrivateImage({
      userId: userA,
      folder: 'avatars',
      buffer: pngBuf,
      claimedMimeType: 'image/png',
    });
    uploadedKeysToCleanup.push(uploaded.storageKey);

    // Cross-user attempt MUST throw ForbiddenException (403)
    await expect(
      storageService.getPresignedDownloadUrl(uploaded.storageKey, userB, {
        expectedFolder: 'avatars',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Short-lived presigned URL with 1s TTL expires and returns 403 after waiting 2.2s
    const shortLived = await storageService.getPresignedDownloadUrl(uploaded.storageKey, userA, {
      expectedFolder: 'avatars',
      ttlSec: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 2200));
    const expiredRes = await fetch(shortLived.url);
    expect(expiredRes.status).toBe(403);
  });

  it('rejects disguised/corrupt buffers, oversized payloads (>10MB), path traversal keys, and supports deleteObject cleanup', async () => {
    const userId = randomUUID();

    await expect(
      storageService.uploadPrivateImage({
        userId,
        folder: 'avatars',
        buffer: Buffer.from('MZ\x90\x00This is an executable posing as JPEG'),
        claimedMimeType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      storageService.uploadPrivateImage({
        userId,
        folder: 'avatars',
        buffer: Buffer.alloc(10 * 1024 * 1024 + 5, 0xff),
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    await expect(
      storageService.getPresignedDownloadUrl(`avatars/${userId}/../../secret.jpg`, userId),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Verify presigned PUT + delete cleanup works on MinIO
    const webpBuf = await sharp({
      create: { width: 16, height: 16, channels: 3, background: { r: 90, g: 90, b: 220 } },
    })
      .webp()
      .toBuffer();

    const uploadTarget = await storageService.createPresignedUploadUrl({
      userId,
      folder: 'scans',
      mimeType: 'image/webp',
      ttlSec: 60,
    });

    const putRes = await fetch(uploadTarget.url, {
      method: 'PUT',
      headers: { 'Content-Type': 'image/webp' },
      body: new Uint8Array(webpBuf),
    });
    expect(putRes.status).toBe(200);
    expect(await storageService.objectExists(uploadTarget.storageKey)).toBe(true);

    await storageService.deleteObject(uploadTarget.storageKey);
    expect(await storageService.objectExists(uploadTarget.storageKey)).toBe(false);
  });

  it('stores synthetic verification PDF privately with attachment headers, rejects malformed PDFs, and enforces ownership', async () => {
    const doctorA = randomUUID();
    const doctorB = randomUUID();
    const syntheticPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
      'latin1',
    );

    const uploaded = await storageService.uploadPrivateDocument({
      userId: doctorA,
      folder: 'verification-docs',
      buffer: syntheticPdf,
      claimedMimeType: 'application/pdf',
    });
    uploadedKeysToCleanup.push(uploaded.storageKey);

    expect(uploaded.mimeType).toBe('application/pdf');
    expect(uploaded.malwareScan.status).toBe('scanner_not_configured');

    // Anonymous direct GET must be denied (403)
    const endpoint = process.env.S3_ENDPOINT ?? 'http://127.0.0.1:9000';
    const bucket = process.env.TEST_S3_BUCKET ?? 'naillix-test-media';
    const anonRes = await fetch(`${endpoint}/${bucket}/${uploaded.storageKey}`);
    expect(anonRes.status).toBe(403);

    // Cross-doctor presigned URL must fail (403)
    await expect(
      storageService.getPresignedDownloadUrl(uploaded.storageKey, doctorB, {
        expectedFolder: 'verification-docs',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    // Authorized download includes attachment Content-Disposition & application/pdf
    const signed = await storageService.getPresignedDownloadUrl(uploaded.storageKey, doctorA, {
      expectedFolder: 'verification-docs',
      forceAttachment: true,
      responseContentType: 'application/pdf',
      downloadFilename: 'medical_license.pdf',
      ttlSec: 60,
    });
    const downloadRes = await fetch(signed.url);
    expect(downloadRes.status).toBe(200);
    expect(downloadRes.headers.get('content-type')).toContain('application/pdf');
    expect(downloadRes.headers.get('content-disposition')).toContain('attachment');

    // Malformed PDF rejected cleanly (400)
    await expect(
      storageService.uploadPrivateDocument({
        userId: doctorA,
        folder: 'verification-docs',
        buffer: Buffer.from('%PDF-1.4\ncorrupted-no-eof', 'latin1'),
        claimedMimeType: 'application/pdf',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
