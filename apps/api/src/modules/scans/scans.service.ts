import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Prisma, type AuditLog, type NailScan, type ScanReview } from '@prisma/client';
import { isUUID } from 'class-validator';
import { PDFDocument } from 'pdf-lib';
import { z } from 'zod';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import { StorageService, UploadedPrivateObject } from '../../common/storage/storage.service';
import { ReportEntitlements, ScanAccess } from './scan-access';
import { ScanHistoryQuery, ScanInput } from './scan.dto';
import { reportSchema } from './inference.client';
import { ScanWorker } from './scan-worker';

const dimensions = z.object({
  width: z.number().int().positive(),
  height: z.number().int().positive(),
});
const summary = {
  id: true,
  createdAt: true,
  processingState: true,
  aiStatus: true,
  reviewStatus: true,
  processedAt: true,
  failureCode: true,
} as const;
export type ScanSummary = Prisma.NailScanGetPayload<{ select: typeof summary }>;
export interface ScanHistory {
  items: ScanSummary[];
  total: number;
  page: number;
  limit: number;
}
export interface ScanDetail
  extends ScanSummary, Pick<NailScan, 'patientNote' | 'symptoms' | 'geneticDiagnosisFlag'> {
  images: {
    id: string;
    url: string | null;
    dimensions?: { width: number; height: number } | null;
  }[];
  doctorReviews: Pick<
    ScanReview,
    'id' | 'actionType' | 'assessmentText' | 'retakeReasons' | 'createdAt'
  >[];
  source: 'simulation' | 'screening' | null;
  fullAccess: boolean;
  report: z.infer<typeof reportSchema> | null;
  preview: {
    imageCount: number;
    modelVersion: string;
    clinicalInterpretation: 'simulation_only' | 'professional_review_required' | 'inconclusive';
  } | null;
  disclaimer: string;
}
const disclaimer =
  'AI-generated screening only. A qualified clinician must assess the result. Model scores do not measure diagnostic accuracy.';
const unavailable = (): NotFoundException => new NotFoundException('Scan not found');

@Injectable()
export class ScansService {
  constructor(
    private readonly db: PrismaService,
    private readonly storage: StorageService,
    private readonly config: ConfigService<EnvConfig, true>,
    private readonly worker: ScanWorker,
    private readonly access: ScanAccess,
    private readonly entitlement: ReportEntitlements,
  ) {}
  private audit(
    tx: Prisma.TransactionClient,
    actor: AuthenticatedUser,
    action: string,
    id?: string,
  ): Prisma.PrismaPromise<AuditLog> {
    return tx.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action,
        targetType: 'nail_scan',
        targetId: id,
      },
    });
  }
  private async withUploads<T>(
    actor: AuthenticatedUser,
    files: Express.Multer.File[],
    limit: number,
    commit: (objects: UploadedPrivateObject[]) => Promise<T>,
  ): Promise<T> {
    if (files.length > limit) throw new BadRequestException('Scan image limit exceeded');
    const objects: UploadedPrivateObject[] = [];
    try {
      for (const file of files) {
        if (!['image/jpeg', 'image/png'].includes(file.mimetype))
          throw new BadRequestException('Expected JPEG or PNG');
        objects.push(
          await this.storage.uploadPrivateImage({
            userId: actor.id,
            folder: 'scans',
            buffer: file.buffer,
            claimedMimeType: file.mimetype,
          }),
        );
      }
      return await commit(objects);
    } catch (error) {
      await Promise.all(objects.map((obj) => this.storage.deleteObject(obj.storageKey)));
      throw error;
    }
  }
  private imageRows(
    objects: UploadedPrivateObject[],
    offset = 0,
  ): Prisma.ScanImageCreateWithoutScanInput[] {
    return objects.map((im, i) => ({
      imageUrl: im.storageKey,
      sortOrder: offset + i + 1,
      qualityChecks: { width: im.width, height: im.height },
    }));
  }
  async create(
    actor: AuthenticatedUser,
    input: ScanInput,
    files: Express.Multer.File[],
    key: string,
  ): Promise<ScanSummary> {
    const limit = this.config.get(
      this.config.get('SCAN_CLIENT_POLICY') === 'web'
        ? 'SCAN_MAX_PHOTOS_WEB'
        : 'SCAN_MAX_PHOTOS_MOBILE',
      { infer: true },
    );
    const existing = await this.db.nailScan.findUnique({
      where: { patientId_submissionKey: { patientId: actor.id, submissionKey: key } },
      select: { id: true },
    });
    if (existing) throw new ConflictException('Submission key already used');
    try {
      const row = await this.withUploads(actor, files, limit, (objects) =>
        this.db.$transaction(async (tx) => {
          const scan = await tx.nailScan.create({
            data: {
              patientId: actor.id,
              submissionKey: key,
              imageLimit: limit,
              symptoms: input.symptoms ?? [],
              patientNote: input.patientNote,
              geneticDiagnosisFlag: input.geneticDiagnosisFlag ?? undefined,
              processingState: objects.length ? 'queued' : 'draft',
              images: { create: this.imageRows(objects) },
            },
            select: summary,
          });
          await this.audit(tx, actor, 'scan.create', scan.id);
          return scan;
        }),
      );
      if (files.length) this.worker.wake();
      return row;
    } catch (error) {
      if (PrismaService.isUniqueConstraintViolation(error))
        throw new ConflictException('Submission key already used');
      throw error;
    }
  }
  private async draft(
    actor: AuthenticatedUser,
    id: string,
    tx: Prisma.TransactionClient = this.db,
  ): Promise<Pick<NailScan, 'processingState' | 'imageLimit'>> {
    const row = await tx.nailScan.findFirst({
      where: { id, patientId: actor.id, deletedAt: null },
      select: { processingState: true, imageLimit: true },
    });
    if (!row) throw unavailable();
    if (row.processingState !== 'draft') throw new ConflictException('Scan already submitted');
    return row;
  }
  private async lockDraft(
    actor: AuthenticatedUser,
    id: string,
    tx: Prisma.TransactionClient,
  ): Promise<void> {
    const lock = await tx.nailScan.updateMany({
      where: { id, patientId: actor.id, deletedAt: null, processingState: 'draft' },
      data: { updatedAt: new Date() },
    });
    if (!lock.count) await this.draft(actor, id, tx);
  }
  async upload(
    actor: AuthenticatedUser,
    id: string,
    files: Express.Multer.File[],
  ): Promise<{ imageCount: number }> {
    const draft = await this.draft(actor, id);
    if (!files.length) throw new BadRequestException('At least one image is required');
    return this.withUploads(actor, files, draft.imageLimit, (objects) =>
      this.db.$transaction(async (tx) => {
        await this.lockDraft(actor, id, tx);
        const count = await tx.scanImage.count({ where: { scanId: id } });
        if (count + objects.length > draft.imageLimit)
          throw new BadRequestException('Scan image limit exceeded');
        await tx.scanImage.createMany({
          data: this.imageRows(objects, count).map((im) => ({ ...im, scanId: id })),
        });
        await this.audit(tx, actor, 'scan.upload', id);
        return { imageCount: count + objects.length };
      }),
    );
  }
  async submit(actor: AuthenticatedUser, id: string): Promise<ScanSummary> {
    const row = await this.db.$transaction(async (tx) => {
      await this.lockDraft(actor, id, tx);
      if (!(await tx.scanImage.count({ where: { scanId: id } })))
        throw new BadRequestException('At least one image is required');
      await this.audit(tx, actor, 'scan.submit', id);
      return tx.nailScan.update({
        where: { id },
        data: { processingState: 'queued' },
        select: summary,
      });
    });
    this.worker.wake();
    return row;
  }
  async remove(actor: AuthenticatedUser, id: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const removed = await tx.nailScan.updateMany({
        where: { id, patientId: actor.id, deletedAt: null },
        data: { deletedAt: new Date() },
      });
      if (!removed.count) throw unavailable();
      await this.audit(tx, actor, 'scan.delete', id);
    });
  }
  async history(actor: AuthenticatedUser, query: ScanHistoryQuery): Promise<ScanHistory> {
    const where: Prisma.NailScanWhereInput = { patientId: actor.id, deletedAt: null };
    if (query.status === 'reviewed' || query.status === 'pending')
      where.reviewStatus = query.status;
    else if (query.status) where.aiStatus = query.status;
    if (query.q) {
      if (isUUID(query.q)) where.id = query.q;
      else {
        const start = new Date(query.q + 'T00:00:00Z');
        if (
          !/^\d{4}-\d{2}-\d{2}$/.test(query.q) ||
          !Number.isFinite(+start) ||
          start.toISOString().slice(0, 10) !== query.q
        )
          throw new BadRequestException('Search by UUID or UTC date');
        where.createdAt = { gte: start, lt: new Date(+start + 86400000) };
      }
    }
    const [items, total] = await this.db.$transaction([
      this.db.nailScan.findMany({
        where,
        select: summary,
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.nailScan.count({ where }),
      this.audit(this.db, actor, 'scan.history'),
    ]);
    return { items, total, page: query.page, limit: query.limit };
  }
  async detail(actor: AuthenticatedUser, id: string, pdf = false): Promise<ScanDetail> {
    const scope = await this.access.scope(actor, id);
    const scan = await this.db.nailScan.findFirst({
      where: { AND: [scope, { id, deletedAt: null }] },
      select: {
        ...summary,
        patientId: true,
        symptoms: true,
        patientNote: true,
        geneticDiagnosisFlag: true,
        images: {
          select: { id: true, imageUrl: true, qualityChecks: true },
          orderBy: { sortOrder: 'asc' },
        },
        reviews: {
          select: {
            id: true,
            actionType: true,
            assessmentText: true,
            retakeReasons: true,
            createdAt: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        isReportUnlocked: true,
        aiRawResponse: true,
      },
    });
    if (!scan) throw unavailable();
    const full =
      actor.role === 'doctor' ||
      (await this.entitlement.canRead(scan.patientId, scan.isReportUnlocked));
    if (pdf && !full) throw new ForbiddenException('Full report access required');
    const parsed = reportSchema.safeParse(scan.aiRawResponse);
    const result = parsed.success && scan.processingState === 'completed' ? parsed.data : null;
    const source = result
      ? result.images[0].result.kind === 'simulation'
        ? 'simulation'
        : 'screening'
      : null;
    if (pdf && (!result || source !== 'screening'))
      throw new ConflictException('Screening report unavailable');
    await this.audit(this.db, actor, pdf ? 'scan.pdf' : full ? 'scan.full' : 'scan.preview', id);
    const images = pdf
      ? []
      : await Promise.all(
          scan.images.map(async (image) => {
            // Legacy rows may reference an old synthetic fixture or an unmapped object.
            if (!image.imageUrl.startsWith(`scans/${scan.patientId}/`))
              return { id: image.id, url: null };
            return {
              id: image.id,
              dimensions: dimensions.safeParse(image.qualityChecks).data ?? null,
              url: (
                await this.storage.getPresignedDownloadUrl(image.imageUrl, scan.patientId, {
                  expectedFolder: 'scans',
                })
              ).url,
            };
          }),
        );
    return {
      id,
      createdAt: scan.createdAt,
      processingState: scan.processingState,
      processedAt: scan.processedAt,
      failureCode: scan.failureCode,
      aiStatus: scan.aiStatus,
      reviewStatus: scan.reviewStatus,
      symptoms: scan.symptoms,
      patientNote: scan.patientNote,
      geneticDiagnosisFlag: scan.geneticDiagnosisFlag,
      images,
      doctorReviews: scan.reviews,
      source,
      fullAccess: full,
      report: full ? result : null,
      preview: result
        ? {
            imageCount: result.images.length,
            modelVersion: result.images[0].result.model_version,
            clinicalInterpretation:
              source === 'simulation'
                ? 'simulation_only'
                : result.images.some((im) => im.result.kind === 'inconclusive')
                  ? 'inconclusive'
                  : 'professional_review_required',
          }
        : null,
      disclaimer:
        source === 'simulation' ? 'Development simulation. No medical result.' : disclaimer,
    };
  }
  async pdf(actor: AuthenticatedUser, id: string): Promise<Buffer> {
    const detail = await this.detail(actor, id, true);
    const doc = await PDFDocument.create();
    let page = doc.addPage();
    let y = page.getHeight() - 54;
    function line(value: string): void {
      if (y < 60) {
        page = doc.addPage();
        y = page.getHeight() - 54;
      }
      page.drawText(value, { x: 48, y, size: 11, maxWidth: page.getWidth() - 96, lineHeight: 16 });
      y -= 38;
    }
    line('Naillix | AI screening report');
    line(id);
    line(detail.disclaimer);
    for (const [index, image] of (detail.report?.images ?? []).entries()) {
      if (image.result.kind === 'inconclusive') {
        line(`Image ${index + 1}: inconclusive. Professional review required.`);
        continue;
      }
      if (image.result.kind !== 'screening') continue;
      line(`Image ${index + 1}: ${image.result.label}`);
      line(
        `Classifier score: ${image.result.score.toFixed(4)} | Model: ${image.result.model_version}`,
      );
    }
    line(`Processed: ${detail.processedAt?.toISOString() ?? 'unavailable'}`);
    return Buffer.from(await doc.save());
  }
}
