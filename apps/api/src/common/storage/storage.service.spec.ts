import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import { StorageService } from './storage.service';

describe('StorageService (unit)', () => {
  let service: StorageService;

  const createConfigService = (
    overrides: Record<string, unknown> = {},
  ): ConfigService<never, true> => {
    const defaults: Record<string, unknown> = {
      NODE_ENV: 'test',
      S3_ENDPOINT: 'http://127.0.0.1:9000',
      S3_REGION: 'us-east-1',
      S3_BUCKET: 'naillix-media',
      TEST_S3_BUCKET: 'naillix-test-media',
      S3_ACCESS_KEY_ID: 'minioadmin',
      S3_SECRET_ACCESS_KEY: 'minioadmin',
      S3_FORCE_PATH_STYLE: true,
      S3_PRESIGNED_TTL_SEC: 900,
      ...overrides,
    };

    return {
      get: jest.fn((key: string) => defaults[key]),
    } as unknown as ConfigService<never, true>;
  };

  beforeEach(() => {
    service = new StorageService(createConfigService());
  });

  it('uses TEST_S3_BUCKET instead of primary S3_BUCKET when NODE_ENV is test', () => {
    expect((service as unknown as { bucketName: string }).bucketName).toBe('naillix-test-media');
  });

  it('detects magic bytes for JPEG, PNG, and WebP and rejects executables/plain text', async () => {
    const jpegBuf = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 255, g: 0, b: 0 } },
    })
      .jpeg()
      .toBuffer();

    const pngBuf = await sharp({
      create: { width: 8, height: 8, channels: 4, background: { r: 0, g: 255, b: 0, alpha: 1 } },
    })
      .png()
      .toBuffer();

    const webpBuf = await sharp({
      create: { width: 8, height: 8, channels: 3, background: { r: 0, g: 0, b: 255 } },
    })
      .webp()
      .toBuffer();

    expect(service.detectImageMagicBytes(jpegBuf)).toBe('image/jpeg');
    expect(service.detectImageMagicBytes(pngBuf)).toBe('image/png');
    expect(service.detectImageMagicBytes(webpBuf)).toBe('image/webp');
    expect(service.detectImageMagicBytes(Buffer.from('MZ\x90\x00This is an exe file!'))).toBeNull();
    expect(service.detectImageMagicBytes(Buffer.from('%PDF-1.7\n'))).toBeNull();
    expect(service.detectImageMagicBytes(Buffer.from('short'))).toBeNull();
  });

  it('validates object key syntax against path traversal, URLs, and wrong folders', () => {
    expect(() =>
      service.validateObjectKeySyntax(
        'avatars/11111111-1111-4111-8111-111111111111/a.jpg',
        'avatars',
      ),
    ).not.toThrow();

    expect(() => service.validateObjectKeySyntax('avatars/user/../other/a.jpg', 'avatars')).toThrow(
      BadRequestException,
    );

    expect(() =>
      service.validateObjectKeySyntax('https://evil.example.com/a.jpg', 'avatars'),
    ).toThrow(BadRequestException);

    expect(() => service.validateObjectKeySyntax('/etc/passwd', 'avatars')).toThrow(
      BadRequestException,
    );

    expect(() =>
      service.validateObjectKeySyntax(
        'scans/11111111-1111-4111-8111-111111111111/a.jpg',
        'avatars',
      ),
    ).toThrow(BadRequestException);
  });

  it('enforces strict user ownership on storage keys', () => {
    const ownerId = '11111111-1111-4111-8111-111111111111';
    const otherId = '22222222-2222-4222-8222-222222222222';

    expect(() =>
      service.assertKeyOwnedByUser(`avatars/${ownerId}/avatar.jpg`, ownerId),
    ).not.toThrow();

    expect(() => service.assertKeyOwnedByUser(`avatars/${ownerId}/avatar.jpg`, otherId)).toThrow(
      ForbiddenException,
    );
  });

  it('strips EXIF/IPTC/XMP metadata and rejects empty, oversized, disguised, or MIME-mismatched payloads', async () => {
    type PutCmd = { input: { Body: Buffer; ACL: string } };
    const sendMock = jest.fn<Promise<unknown>, [PutCmd]>().mockResolvedValue({});
    (
      service as unknown as { s3Client: { send: typeof sendMock }; bucketEnsured: boolean }
    ).s3Client = {
      send: sendMock,
    };
    (service as unknown as { bucketEnsured: boolean }).bucketEnsured = true;

    const exifTaggedJpeg = await sharp({
      create: { width: 32, height: 32, channels: 3, background: { r: 20, g: 120, b: 220 } },
    })
      .withMetadata({
        exif: {
          IFD0: {
            Make: 'TestPhone',
            Model: 'SecretGPSDevice',
            Copyright: 'SensitivePatientName',
          },
        },
      })
      .jpeg()
      .toBuffer();

    const preMeta = await sharp(exifTaggedJpeg).metadata();
    expect(preMeta.exif).toBeDefined();

    const userId = '11111111-1111-4111-8111-111111111111';
    const uploaded = await service.uploadPrivateImage({
      userId,
      folder: 'avatars',
      buffer: exifTaggedJpeg,
      claimedMimeType: 'image/jpeg',
    });

    expect(uploaded.storageKey.startsWith(`avatars/${userId}/`)).toBe(true);
    expect(uploaded.mimeType).toBe('image/jpeg');
    expect(sendMock).toHaveBeenCalledTimes(1);

    const putCommandArg = sendMock.mock.calls[0][0];
    expect(putCommandArg.input.ACL).toBe('private');
    const postMeta = await sharp(putCommandArg.input.Body).metadata();
    expect(postMeta.exif).toBeUndefined();

    // Reject empty buffer
    await expect(
      service.uploadPrivateImage({ userId, folder: 'avatars', buffer: Buffer.alloc(0) }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Reject disguised executable claiming image/jpeg
    await expect(
      service.uploadPrivateImage({
        userId,
        folder: 'avatars',
        buffer: Buffer.from('MZ\x90\x00not-an-image-payload'),
        claimedMimeType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Reject PNG content claiming image/jpeg
    const pngBuf = await sharp({
      create: { width: 10, height: 10, channels: 3, background: { r: 10, g: 10, b: 10 } },
    })
      .png()
      .toBuffer();

    await expect(
      service.uploadPrivateImage({
        userId,
        folder: 'avatars',
        buffer: pngBuf,
        claimedMimeType: 'image/jpeg',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);

    // Reject > 10 MB buffer without calling S3
    const oversized = Buffer.alloc(10 * 1024 * 1024 + 1, 0xff);
    await expect(
      service.uploadPrivateImage({ userId, folder: 'avatars', buffer: oversized }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(sendMock).toHaveBeenCalledTimes(1);
  });

  it('validates PDF magic bytes/structure, rejects unsafe/malformed PDFs, and reports scanner_not_configured honestly', async () => {
    type PutDocCmd = {
      input: { Body: Buffer; ACL: string; ContentDisposition?: string; ContentType?: string };
    };
    const sendMock = jest.fn<Promise<unknown>, [PutDocCmd]>().mockResolvedValue({});
    (
      service as unknown as { s3Client: { send: typeof sendMock }; bucketEnsured: boolean }
    ).s3Client = {
      send: sendMock,
    };
    (service as unknown as { bucketEnsured: boolean }).bucketEnsured = true;

    const validPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF\n',
      'latin1',
    );
    const activeJsPdf = Buffer.from(
      '%PDF-1.4\n1 0 obj\n<< /Type /Catalog /OpenAction 2 0 R /JS (app.alert(1)) >>\nendobj\n%%EOF\n',
      'latin1',
    );
    const truncatedPdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>', 'latin1');

    expect(service.detectDocumentMagicBytes(validPdf)).toBe('application/pdf');
    expect(() => service.validatePdfStructure(validPdf)).not.toThrow();
    expect(() => service.validatePdfStructure(activeJsPdf)).toThrow(BadRequestException);
    expect(() => service.validatePdfStructure(truncatedPdf)).toThrow(BadRequestException);

    const userId = '11111111-1111-4111-8111-111111111111';
    const docResult = await service.uploadPrivateDocument({
      userId,
      folder: 'verification-docs',
      buffer: validPdf,
      claimedMimeType: 'application/pdf',
    });

    expect(docResult.mimeType).toBe('application/pdf');
    expect(docResult.storageKey.startsWith(`verification-docs/${userId}/`)).toBe(true);
    expect(docResult.malwareScan).toEqual({
      scanned: false,
      status: 'scanner_not_configured',
    });

    const putArg = sendMock.mock.calls[0][0];
    expect(putArg.input.ACL).toBe('private');
    expect(putArg.input.ContentDisposition).toBe('attachment');
    expect(putArg.input.ContentType).toBe('application/pdf');

    await expect(
      service.uploadPrivateDocument({
        userId,
        folder: 'verification-docs',
        buffer: activeJsPdf,
        claimedMimeType: 'application/pdf',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
