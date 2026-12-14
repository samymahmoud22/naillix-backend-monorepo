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
  Inject,
  Injectable,
  Logger,
  OnModuleInit,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import sharp from 'sharp';
import type { EnvConfig } from '../config/env.validation';
import {
  MALWARE_SCANNER_PORT,
  type IMalwareScannerPort,
  type MalwareScanResult,
} from './malware-scanner.port';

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
  objectId?: string;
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

export interface UploadPrivateDocumentParams {
  userId: string;
  folder: 'verification-docs';
  buffer: Buffer;
  claimedMimeType?: string;
  allowedMimeTypes?: readonly AllowedPrivateMimeType[];
  maxSizeBytes?: number;
}

export interface UploadedPrivateDocument {
  storageKey: string;
  mimeType: AllowedPrivateMimeType;
  sizeBytes: number;
  malwareScan: MalwareScanResult;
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
  private readonly defaultVerificationDocMaxBytes: number;
  private bucketEnsured = false;

  constructor(
    configService: ConfigService<EnvConfig, true>,
    @Optional()
    @Inject(MALWARE_SCANNER_PORT)
    private readonly malwareScanner?: IMalwareScannerPort,
  ) {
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
    this.defaultVerificationDocMaxBytes =
      configService.get('VERIFICATION_DOC_MAX_BYTES', { infer: true }) ?? DEFAULT_MAX_FILE_BYTES;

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
   * Inspects magic bytes for verification documents (JPEG, PNG, PDF).
   */
  detectDocumentMagicBytes(
    buffer: Buffer,
    allowedMimeTypes: readonly AllowedPrivateMimeType[] = [
      'application/pdf',
      'image/jpeg',
      'image/png',
    ],
  ): AllowedPrivateMimeType | null {
    // PDF signature: "%PDF-1." or "%PDF-2."
    if (buffer.length >= 16) {
      const header = buffer.subarray(0, 8).toString('ascii');
      if (
        (header.startsWith('%PDF-1.') || header.startsWith('%PDF-2.')) &&
        allowedMimeTypes.includes('application/pdf')
      ) {
        return 'application/pdf';
      }
    }

    const imageMime = this.detectImageMagicBytes(buffer);
    if (imageMime && allowedMimeTypes.includes(imageMime)) {
      return imageMime;
    }

    return null;
  }

  /**
   * Treats PDFs as untrusted content: checks structural markers (header, obj/endobj, %%EOF)
   * and rejects active scripting or auto-launch payloads.
   */
  validatePdfStructure(buffer: Buffer): void {
    if (buffer.length < 32) {
      throw new BadRequestException('PDF file is truncated or empty');
    }

    const header = buffer.subarray(0, 8).toString('ascii');
    if (!/^%PDF-(1\.[0-7]|2\.0)/.test(header)) {
      throw new BadRequestException('Invalid PDF header version');
    }

    const tail = buffer.subarray(Math.max(0, buffer.length - 2048)).toString('latin1');
    if (!tail.includes('%%EOF')) {
      throw new BadRequestException('Malformed PDF: missing EOF marker');
    }

    const bodyText = buffer.toString('latin1');
    if (!/\bobj\b/.test(bodyText) || !/\bendobj\b/.test(bodyText)) {
      throw new BadRequestException('Malformed PDF: missing valid object definitions');
    }

    if (/\/JavaScript\b|\/JS\b|\/Launch\b|\/OpenAction\b|\/AA\b|\/EmbeddedFile\b/.test(bodyText)) {
      throw new BadRequestException('PDF contains disallowed active or embedded content');
    }
  }

  /**
   * Validates, sanitizes (EXIF strip for images / structure check for PDFs), and uploads
   * verification documents privately with attachment-only disposition metadata.
   */
  async uploadPrivateDocument(
    params: UploadPrivateDocumentParams,
  ): Promise<UploadedPrivateDocument> {
    const maxSizeBytes = params.maxSizeBytes ?? this.defaultVerificationDocMaxBytes;
    if (!params.buffer || params.buffer.length === 0) {
      throw new BadRequestException('Uploaded document file is empty');
    }
    if (params.buffer.length > maxSizeBytes) {
      throw new BadRequestException(
        `Uploaded document exceeds maximum allowed size of ${Math.round(maxSizeBytes / (1024 * 1024))} MB`,
      );
    }

    const allowed = params.allowedMimeTypes ?? ['application/pdf', 'image/jpeg', 'image/png'];
    const detectedMime = this.detectDocumentMagicBytes(params.buffer, allowed);
    if (!detectedMime) {
      throw new BadRequestException(
        `Invalid or unsupported document content. Permitted formats: ${allowed.join(', ')}.`,
      );
    }

    if (
      params.claimedMimeType &&
      params.claimedMimeType !== 'application/octet-stream' &&
      params.claimedMimeType.toLowerCase() !== detectedMime
    ) {
      throw new BadRequestException('Uploaded document content does not match declared MIME type');
    }

    const malwareScan: MalwareScanResult = this.malwareScanner
      ? await this.malwareScanner.scanBuffer(params.buffer, detectedMime)
      : { scanned: false, status: 'scanner_not_configured' };

    if (malwareScan.status === 'infected') {
      throw new BadRequestException('Uploaded document was rejected by security screening');
    }
    if (malwareScan.status === 'scanner_unavailable') {
      throw new ServiceUnavailableException(
        'Malware scanning service is currently unavailable; upload rejected (fail-closed)',
      );
    }

    let finalBuffer: Buffer;
    let ext: string;

    if (detectedMime === 'application/pdf') {
      this.validatePdfStructure(params.buffer);
      finalBuffer = params.buffer;
      ext = 'pdf';
    } else {
      const sanitized = await this.sanitizeAndStripMetadata(params.buffer, detectedMime);
      finalBuffer = sanitized.buffer;
      ext = detectedMime === 'image/jpeg' ? 'jpg' : detectedMime === 'image/png' ? 'png' : 'webp';
    }

    const storageKey = `${params.folder}/${params.userId}/${randomUUID()}.${ext}`;
    const client = this.requireClient();
    const bucket = this.requireBucket();
    await this.ensurePrivateBucket();

    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        Body: finalBuffer,
        ContentType: detectedMime,
        ContentDisposition: 'attachment',
        ACL: 'private',
        Metadata: {
          ownerId: params.userId,
          malwareScanStatus: malwareScan.status,
          untrustedContent: detectedMime === 'application/pdf' ? 'true' : 'false',
        },
      }),
    );

    return {
      storageKey,
      mimeType: detectedMime,
      sizeBytes: finalBuffer.length,
      malwareScan,
    };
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
    if (
      (params.folder === 'scans' || params.folder === 'chat') &&
      sanitized.buffer.length > maxSizeBytes
    ) {
      throw new BadRequestException('Sanitized image exceeds size limit');
    }
    const ext =
      detectedMime === 'image/jpeg' ? 'jpg' : detectedMime === 'image/png' ? 'png' : 'webp';
    const storageKey = `${params.folder}/${params.userId}/${params.objectId ?? randomUUID()}.${ext}`;
    this.validateObjectKeySyntax(storageKey, params.folder);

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
      forceAttachment?: boolean;
      responseContentType?: string;
      downloadFilename?: string;
    },
  ): Promise<PresignedUrlResult> {
    this.validateObjectKeySyntax(storageKey, options?.expectedFolder);

    if (!options?.skipOwnershipCheck) {
      this.assertKeyOwnedByUser(storageKey, actorUserId);
    }

    const client = this.requireClient();
    const bucket = this.requireBucket();
    const ttlSec = Math.min(Math.max(options?.ttlSec ?? this.defaultPresignedTtlSec, 1), 3600);

    const safeFilename = options?.downloadFilename?.replace(/[^a-zA-Z0-9._-]/g, '_');
    const contentDisposition = options?.forceAttachment
      ? safeFilename
        ? `attachment; filename="${safeFilename}"`
        : 'attachment'
      : undefined;

    const url = await getSignedUrl(
      client,
      new GetObjectCommand({
        Bucket: bucket,
        Key: storageKey,
        ...(contentDisposition ? { ResponseContentDisposition: contentDisposition } : {}),
        ...(options?.responseContentType
          ? { ResponseContentType: options.responseContentType }
          : {}),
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

  async readScanImage(key: string, owner: string, signal: AbortSignal): Promise<Uint8Array> {
    this.validateObjectKeySyntax(key, 'scans');
    this.assertKeyOwnedByUser(key, owner);
    const object = await this.requireClient().send(
      new GetObjectCommand({ Bucket: this.requireBucket(), Key: key }),
      { abortSignal: signal },
    );
    if (!object.Body || !object.ContentLength || object.ContentLength > DEFAULT_MAX_FILE_BYTES) {
      object.Body?.transformToWebStream()
        .cancel()
        .catch(() => undefined);
      throw new BadRequestException('Invalid private scan image');
    }
    return object.Body.transformToByteArray();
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
      let formatted: typeof pipeline;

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
