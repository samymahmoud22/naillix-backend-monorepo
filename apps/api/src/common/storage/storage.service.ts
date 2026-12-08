import { randomUUID } from 'node:crypto';
import {
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  PutBucketPolicyCommand,
  PutObjectCommand,
  PutPublicAccessBlockCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { EnvConfig } from '../config/env.validation';

export type AllowedImageMimeType = 'image/jpeg' | 'image/png' | 'image/webp';
export type AllowedPrivateMimeType = AllowedImageMimeType | 'application/pdf';

export interface StorageHealthResult {
  status: 'up' | 'down' | 'not_configured';
  bucket?: string;
  latencyMs?: number;
}

export interface UploadPrivateImageParams {
  userId: string;
  folder: 'avatars' | 'scans' | 'chat';
  buffer: Buffer;
  claimedMimeType?: string;
  maxSizeBytes?: number;
}

export interface UploadedPrivateObject {
  storageKey: string;
  mimeType: AllowedImageMimeType;
  sizeBytes: number;
  width: number;
  height: number;
}

export interface PresignedUrlResult {
  url: string;
  expiresInSec: number;
  storageKey: string;
}

const DEFAULT_MAX_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

@Injectable()
export class StorageService implements OnModuleInit {
  private readonly logger = new Logger(StorageService.name);
  private readonly s3Client: S3Client | null;
  private readonly bucketName: string | undefined;
  private readonly endpoint: string | undefined;
  private readonly defaultPresignedTtlSec: number;
  private bucketEnsured = false;

  constructor(configService: ConfigService<EnvConfig, true>) {
    const nodeEnv = configService.get('NODE_ENV', { infer: true });
    const isTestRuntime = nodeEnv === 'test' || Boolean(process.env.JEST_WORKER_ID);

    this.endpoint = configService.get('S3_ENDPOINT', { infer: true });
    const region = configService.get('S3_REGION', { infer: true });
    const primaryBucket = configService.get('S3_BUCKET', { infer: true });
    const testBucket = configService.get('TEST_S3_BUCKET', { infer: true });
    this.bucketName = isTestRuntime && testBucket ? testBucket : primaryBucket;

    const accessKeyId = configService.get('S3_ACCESS_KEY_ID', { infer: true });
    const secretAccessKey = configService.get('S3_SECRET_ACCESS_KEY', { infer: true });
    const forcePathStyle = configService.get('S3_FORCE_PATH_STYLE', { infer: true });
    this.defaultPresignedTtlSec = configService.get('S3_PRESIGNED_TTL_SEC', { infer: true });

    if (this.endpoint && this.bucketName && accessKeyId && secretAccessKey) {
      this.s3Client = new S3Client({
        endpoint: this.endpoint,
        region,
        forcePathStyle,
        credentials: {
          accessKeyId,
          secretAccessKey,
        },
      });
    } else {
      this.s3Client = null;
    }
  }

  async onModuleInit(): Promise<void> {
    if (!this.s3Client || !this.bucketName) {
      this.logger.warn('S3/MinIO storage is not configured; skipping bucket initialization');
      return;
    }

    try {
      await this.ensurePrivateBucket();
    } catch (error: unknown) {
      this.logger.warn(
        `Unable to pre-initialize S3 bucket "${this.bucketName}": ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
    }
  }

  isConfigured(): boolean {
    return Boolean(this.s3Client && this.bucketName);
  }

  getBucketName(): string | undefined {
    return this.bucketName;
  }

  /**
   * Ensures the private bucket exists and enforces private access controls.
   */
  async ensurePrivateBucket(): Promise<void> {
    const client = this.requireClient();
    const bucket = this.requireBucket();

    if (this.bucketEnsured) {
      return;
    }

    try {
      await client.send(new HeadBucketCommand({ Bucket: bucket }));
    } catch {
      await client.send(new CreateBucketCommand({ Bucket: bucket }));
      this.logger.log(`Created private storage bucket "${bucket}"`);
    }

    // Best-effort S3 PublicAccessBlock & deny-insecure/public policy (MinIO ignores/supports selectively)
    try {
      await client.send(
        new PutPublicAccessBlockCommand({
          Bucket: bucket,
          PublicAccessBlockConfiguration: {
            BlockPublicAcls: true,
            IgnorePublicAcls: true,
            BlockPublicPolicy: true,
            RestrictPublicBuckets: true,
          },
        }),
      );
    } catch {
      // MinIO community edition may not implement PutPublicAccessBlock; apply explicit deny-public policy
      const denyAnonymousPolicy = JSON.stringify({
        Version: '2012-10-17',
        Statement: [
          {
            Sid: 'DenyAnonymousReads',
            Effect: 'Deny',
            Principal: '*',
            Action: 's3:GetObject',
            Resource: `arn:aws:s3:::${bucket}/*`,
            Condition: {
              StringNotEquals: {
                'aws:PrincipalType': 'User',
              },
            },
          },
        ],
      });
      await client
        .send(new PutBucketPolicyCommand({ Bucket: bucket, Policy: denyAnonymousPolicy }))
        .catch(() => undefined);
    }

    this.bucketEnsured = true;
  }

  async checkHealth(): Promise<StorageHealthResult> {
    if (!this.s3Client || !this.bucketName) {
      return { status: 'not_configured' };
    }

    const start = performance.now();
    try {
      await this.ensurePrivateBucket();
      await this.s3Client.send(new HeadBucketCommand({ Bucket: this.bucketName }));
      return {
        status: 'up',
        bucket: this.bucketName,
        latencyMs: Number((performance.now() - start).toFixed(2)),
      };
    } catch (error: unknown) {
      this.logger.error(
        'S3/MinIO storage health check failed',
        error instanceof Error ? error.message : String(error),
      );
      return { status: 'down', bucket: this.bucketName };
    }
  }

  /**
   * Inspects file magic bytes instead of trusting client extensions or Content-Type headers.
   */
  detectImageMagicBytes(buffer: Buffer): AllowedImageMimeType | null {
    if (buffer.length < 12) {
      return null;
    }

    // JPEG: FF D8 FF
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      return 'image/jpeg';
    }

    // PNG: 89 50 4E 47 0D 0A 1A 0A
    if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return 'image/png';
    }

    // WebP: RIFF....WEBP
    if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      return 'image/webp';
    }

    return null;
  }

  /**
   * Validates image magic bytes, decodes with sharp, strips EXIF/GPS metadata via re-encoding,
   * and uploads to a unique user-scoped private S3/MinIO object key.
   */
  async uploadPrivateImage(params: UploadPrivateImageParams): Promise<UploadedPrivateObject> {
    const maxSizeBytes = params.maxSizeBytes ?? DEFAULT_MAX_FILE_BYTES;
    if (!params.buffer || params.buffer.length === 0) {
      throw new BadRequestException('Uploaded image file is empty');
    }
    if (params.buffer.length > maxSizeBytes) {
      throw new BadRequestException(
        `Uploaded image exceeds maximum allowed size of ${Math.round(maxSizeBytes / (1024 * 1024))} MB`,
      );
    }

    const detectedMime = this.detectImageMagicBytes(params.buffer);
    if (!detectedMime) {
      throw new BadRequestException(
        'Invalid or unsupported image content. Only valid JPEG, PNG, and WebP images are permitted.',
      );
    }

    if (
      params.claimedMimeType &&
      params.claimedMimeType !== 'application/octet-stream' &&
      params.claimedMimeType.toLowerCase() !== detectedMime
    ) {
      throw new BadRequestException('Uploaded file content does not match declared MIME type');
    }

    const sanitized = await this.sanitizeAndStripMetadata(params.buffer, detectedMime);
    const ext =
      detectedMime === 'image/jpeg' ? 'jpg' : detectedMime === 'image/png' ? 'png' : 'webp';
    const storageKey = `${params.folder}/${params.userId}/${randomUUID()}.${ext}`;

    const client = this.requireClient();
    const bucket = this.requireBucket();
    await this.ensurePrivateBucket();

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        Body: sanitized.buffer,
        ContentType: detectedMime,
        ACL: 'private',
        Metadata: {
          ownerId: params.userId,
          exifStripped: 'true',
        },
      }),
    );

    return {
      storageKey,
      mimeType: detectedMime,
      sizeBytes: sanitized.buffer.length,
      width: sanitized.width,
      height: sanitized.height,
    };
  }

  /**
   * Validates object key safety & ownership, then generates a short-lived presigned GET URL.
   */
  async getPresignedDownloadUrl(
    storageKey: string,
    actorUserId: string,
    options?: {
      ttlSec?: number;
      skipOwnershipCheck?: boolean;
      expectedFolder?: string;
    },
  ): Promise<PresignedUrlResult> {
    this.validateObjectKeySyntax(storageKey, options?.expectedFolder);

    if (!options?.skipOwnershipCheck) {
      this.assertKeyOwnedByUser(storageKey, actorUserId);
    }

    const client = this.requireClient();
    const bucket = this.requireBucket();
    const ttlSec = Math.min(Math.max(options?.ttlSec ?? this.defaultPresignedTtlSec, 1), 3600);

    const url = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: storageKey,
      }),
      { expiresIn: ttlSec },
    );

    return {
      url,
      expiresInSec: ttlSec,
      storageKey,
    };
  }

  /**
   * Generates a short-lived presigned PUT URL scoped strictly to a user-owned unique key.
   */
  async createPresignedUploadUrl(params: {
    userId: string;
    folder: 'avatars' | 'scans' | 'chat';
    mimeType: AllowedImageMimeType;
    ttlSec?: number;
  }): Promise<PresignedUrlResult> {
    const ext =
      params.mimeType === 'image/jpeg' ? 'jpg' : params.mimeType === 'image/png' ? 'png' : 'webp';
    const storageKey = `${params.folder}/${params.userId}/${randomUUID()}.${ext}`;
    const client = this.requireClient();
    const bucket = this.requireBucket();
    await this.ensurePrivateBucket();

    const ttlSec = Math.min(Math.max(params.ttlSec ?? this.defaultPresignedTtlSec, 1), 900);
    const url = await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        ContentType: params.mimeType,
        ACL: 'private',
      }),
      { expiresIn: ttlSec },
    );

    return {
      url,
      expiresInSec: ttlSec,
      storageKey,
    };
  }

  async objectExists(storageKey: string): Promise<boolean> {
    this.validateObjectKeySyntax(storageKey);
    const client = this.requireClient();
    const bucket = this.requireBucket();
    try {
      await client.send(new HeadObjectCommand({ Bucket: bucket, Key: storageKey }));
      return true;
    } catch {
      return false;
    }
  }

  async deleteObject(storageKey: string): Promise<void> {
    this.validateObjectKeySyntax(storageKey);
    const client = this.requireClient();
    const bucket = this.requireBucket();
    await client.send(
      new DeleteObjectCommand({
        Bucket: bucket,
        Key: storageKey,
      }),
    );
  }

  validateObjectKeySyntax(storageKey: string, expectedFolder?: string): void {
    const key = storageKey.trim();
    if (
      key.length === 0 ||
      key.startsWith('/') ||
      key.includes('..') ||
      key.includes('\\') ||
      key.includes('://') ||
      !/^[a-zA-Z0-9/_.-]+$/.test(key)
    ) {
      throw new BadRequestException('Invalid private object storage key');
    }

    if (expectedFolder && !key.startsWith(`${expectedFolder}/`)) {
      throw new BadRequestException(`Storage key must belong to folder "${expectedFolder}"`);
    }
  }

  assertKeyOwnedByUser(storageKey: string, userId: string): void {
    const segments = storageKey.split('/');
    // Expected format: <folder>/<userId>/<filename>
    if (segments.length < 3 || segments[1] !== userId) {
      throw new ForbiddenException('You do not have access to this private file');
    }
  }

  private async sanitizeAndStripMetadata(
    input: Buffer,
    mimeType: AllowedImageMimeType,
  ): Promise<{ buffer: Buffer; width: number; height: number }> {
    try {
      const pipeline = sharp(input, { failOn: 'error', limitInputPixels: 40_000_000 }).rotate();
      let formatted: sharp.Sharp;

      if (mimeType === 'image/jpeg') {
        formatted = pipeline.jpeg({ quality: 90, mozjpeg: true });
      } else if (mimeType === 'image/png') {
        formatted = pipeline.png({ compressionLevel: 9 });
      } else {
        formatted = pipeline.webp({ quality: 90 });
      }

      // Calling toBuffer() without keepMetadata()/withMetadata() strips EXIF, GPS, IPTC, XMP
      const { data, info } = await formatted.toBuffer({ resolveWithObject: true });
      if (!info.width || !info.height || info.width <= 0 || info.height <= 0) {
        throw new BadRequestException('Invalid image dimensions');
      }
      return {
        buffer: data,
        width: info.width,
        height: info.height,
      };
    } catch (error: unknown) {
      if (error instanceof BadRequestException) {
        throw error;
      }
      throw new BadRequestException('Corrupted or invalid image payload');
    }
  }

  private requireClient(): S3Client {
    if (!this.s3Client) {
      throw new ServiceUnavailableException('Private object storage is not configured');
    }
    return this.s3Client;
  }

  private requireBucket(): string {
    if (!this.bucketName) {
      throw new ServiceUnavailableException('Private object storage bucket is not configured');
    }
    return this.bucketName;
  }
}
