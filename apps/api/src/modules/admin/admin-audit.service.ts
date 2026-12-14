import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentStatus, Prisma } from '@prisma/client';
import type { EnvConfig } from '../../common/config/env.validation';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { AdminExportPaymentsQueryDto, AdminListAuditLogsQueryDto } from './dto/admin.dto';

const SENSITIVE_AUDIT_KEYS = new Set([
  'password',
  'passwordHash',
  'otp',
  'otpCode',
  'codeHash',
  'token',
  'accessToken',
  'refreshToken',
  'tokenHash',
  'tokenCiphertext',
  'fcmToken',
  'iban',
  'ibanCiphertext',
  'bankAccount',
  'presignedUrl',
  'signedUrl',
  'messageBody',
  'clinicalNotes',
  'diagnosis',
  'nationalId',
]);

/**
 * Escapes CSV cells to prevent spreadsheet formula injection (=, +, -, @, \t, \r)
 * and conforms to RFC 4180 quoting.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  let str: string;
  if (typeof value === 'string') {
    str = value;
  } else if (typeof value === 'number' || typeof value === 'boolean') {
    str = String(value);
  } else if (value instanceof Date) {
    str = value.toISOString();
  } else {
    str = JSON.stringify(value);
  }
  const trimmedLeading = str.replace(/^[\s]+/, '');
  if (/^[=+\-@\t\r]/.test(str) || /^[=+\-@]/.test(trimmedLeading)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function sanitizeAuditMetadata(input: Prisma.JsonValue): Record<string, unknown> {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return {};
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    if (SENSITIVE_AUDIT_KEYS.has(k) || /secret|password|token|iban|presigned/i.test(k)) {
      out[k] = '[REDACTED]';
    } else if (v && typeof v === 'object' && !Array.isArray(v)) {
      out[k] = sanitizeAuditMetadata(v);
    } else if (typeof v === 'string' && /X-Amz-Signature=/i.test(v)) {
      out[k] = '[REDACTED_URL]';
    } else {
      out[k] = v;
    }
  }
  return out;
}

@Injectable()
export class AdminAuditService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly configService: ConfigService<EnvConfig, true>,
  ) {}

  async listAuditLogs(query: AdminListAuditLogsQueryDto) {
    const limit = Math.min(query.limit ?? 25, 100);

    let cursorCreatedAt: Date | undefined;
    let cursorId: string | undefined;
    if (query.cursor) {
      try {
        const decoded = Buffer.from(query.cursor, 'base64url').toString('utf8');
        const [iso, id] = decoded.split('|');
        const parsedDate = new Date(iso);
        if (!iso || !id || Number.isNaN(parsedDate.getTime())) {
          throw new Error('Invalid cursor');
        }
        cursorCreatedAt = parsedDate;
        cursorId = id;
      } catch {
        throw new BadRequestException('Invalid pagination cursor');
      }
    }

    const where: Prisma.AuditLogWhereInput = {
      ...(query.action ? { action: query.action } : {}),
      ...(query.actorId ? { actorId: query.actorId } : {}),
      ...(query.targetType ? { targetType: query.targetType } : {}),
      ...(query.targetId ? { targetId: query.targetId } : {}),
      ...(query.from || query.to
        ? {
            createdAt: {
              ...(query.from ? { gte: new Date(query.from) } : {}),
              ...(query.to ? { lte: new Date(query.to) } : {}),
            },
          }
        : {}),
      ...(cursorCreatedAt && cursorId
        ? {
            OR: [
              { createdAt: { lt: cursorCreatedAt } },
              { createdAt: cursorCreatedAt, id: { lt: cursorId } },
            ],
          }
        : {}),
    };

    const rows = await this.prisma.auditLog.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: limit + 1,
      select: {
        id: true,
        actorId: true,
        actorRole: true,
        action: true,
        targetType: true,
        targetId: true,
        metadata: true,
        createdAt: true,
      },
    });

    const hasMore = rows.length > limit;
    const pageItems = hasMore ? rows.slice(0, limit) : rows;
    const last = pageItems[pageItems.length - 1];
    const nextCursor =
      hasMore && last
        ? Buffer.from(`${last.createdAt.toISOString()}|${last.id}`, 'utf8').toString('base64url')
        : null;

    return {
      items: pageItems.map((r) => ({
        id: r.id,
        actorId: r.actorId,
        actorRole: r.actorRole,
        action: r.action,
        targetType: r.targetType,
        targetId: r.targetId,
        metadata: sanitizeAuditMetadata(r.metadata),
        createdAt: r.createdAt,
      })),
      nextCursor,
      hasMore,
    };
  }

  async getAuditLogDetail(actor: AuthenticatedUser, auditLogId: string, ipAddress?: string | null) {
    const row = await this.prisma.auditLog.findUnique({
      where: { id: auditLogId },
      select: {
        id: true,
        actorId: true,
        actorRole: true,
        action: true,
        targetType: true,
        targetId: true,
        metadata: true,
        ipAddress: true,
        createdAt: true,
      },
    });
    if (!row) {
      throw new NotFoundException('Audit log entry not found');
    }

    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.audit_log_viewed',
        targetType: 'audit_log',
        targetId: auditLogId,
        ipAddress: ipAddress?.slice(0, 45) ?? null,
        metadata: { viewedAction: row.action } satisfies Prisma.InputJsonObject,
      },
    });

    return {
      ...row,
      metadata: sanitizeAuditMetadata(row.metadata),
    };
  }

  /**
   * Generates a bounded, formula-injection-safe CSV export of payments and audits the export.
   * Never includes bank IBANs, raw card tokens, medical records, or credentials.
   */
  async exportPaymentsCsv(
    actor: AuthenticatedUser,
    query: AdminExportPaymentsQueryDto,
    ipAddress?: string | null,
  ): Promise<{ filename: string; csv: string; rowCount: number }> {
    const now = new Date();
    const to = query.to ? new Date(query.to) : now;
    const from = query.from
      ? new Date(query.from)
      : new Date(to.getTime() - 30 * 24 * 60 * 60 * 1000);

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime()) || from > to) {
      throw new BadRequestException('Invalid date range for export');
    }
    if ((to.getTime() - from.getTime()) / (24 * 60 * 60 * 1000) > 366) {
      throw new BadRequestException('Export date range cannot exceed 366 days');
    }

    const maxRows = this.configService.get('ADMIN_EXPORT_MAX_ROWS', { infer: true });

    const payments = await this.prisma.payment.findMany({
      where: {
        createdAt: { gte: from, lte: to },
        ...(query.status ? { status: query.status } : {}),
      },
      orderBy: { createdAt: 'desc' },
      take: maxRows,
      select: {
        referenceCode: true,
        entityType: true,
        status: true,
        method: true,
        amountEgp: true,
        refundedAmountEgp: true,
        verifiedAt: true,
        createdAt: true,
        user: { select: { fullName: true } },
      },
    });

    const header = [
      'reference_code',
      'entity_type',
      'status',
      'method',
      'amount_egp',
      'refunded_amount_egp',
      'verified_at',
      'created_at',
      'payer_name',
    ].join(',');

    const lines = [header];
    for (const p of payments) {
      lines.push(
        [
          sanitizeCsvCell(p.referenceCode),
          sanitizeCsvCell(p.entityType),
          sanitizeCsvCell(p.status),
          sanitizeCsvCell(p.method),
          sanitizeCsvCell(Number(p.amountEgp).toFixed(2)),
          sanitizeCsvCell(Number(p.refundedAmountEgp).toFixed(2)),
          sanitizeCsvCell(p.verifiedAt ? p.verifiedAt.toISOString() : ''),
          sanitizeCsvCell(p.createdAt.toISOString()),
          sanitizeCsvCell(p.user.fullName),
        ].join(','),
      );
    }

    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.export_payments_csv',
        targetType: 'payment',
        ipAddress: ipAddress?.slice(0, 45) ?? null,
        metadata: {
          from: from.toISOString(),
          to: to.toISOString(),
          statusFilter: query.status ?? null,
          rowCount: payments.length,
        } satisfies Prisma.InputJsonObject,
      },
    });

    const dateTag = now.toISOString().slice(0, 10);
    return {
      filename: `naillix-payments-${dateTag}.csv`,
      csv: lines.join('\r\n') + '\r\n',
      rowCount: payments.length,
    };
  }

  async exportPatientsSummaryCsv(
    actor: AuthenticatedUser,
    ipAddress?: string | null,
  ): Promise<{ filename: string; csv: string; rowCount: number }> {
    const maxRows = this.configService.get('ADMIN_EXPORT_MAX_ROWS', { infer: true });
    const patients = await this.prisma.user.findMany({
      where: { role: 'patient', deletedAt: null },
      orderBy: { createdAt: 'desc' },
      take: maxRows,
      select: {
        id: true,
        fullName: true,
        status: true,
        locale: true,
        emailVerifiedAt: true,
        createdAt: true,
      },
    });

    const header = [
      'user_id',
      'full_name',
      'status',
      'locale',
      'email_verified',
      'created_at',
    ].join(',');
    const lines = [header];
    for (const p of patients) {
      lines.push(
        [
          sanitizeCsvCell(p.id),
          sanitizeCsvCell(p.fullName),
          sanitizeCsvCell(p.status),
          sanitizeCsvCell(p.locale),
          sanitizeCsvCell(Boolean(p.emailVerifiedAt)),
          sanitizeCsvCell(p.createdAt.toISOString()),
        ].join(','),
      );
    }

    await this.prisma.auditLog.create({
      data: {
        actorId: actor.id,
        actorRole: actor.role,
        action: 'admin.export_patients_csv',
        targetType: 'user',
        ipAddress: ipAddress?.slice(0, 45) ?? null,
        metadata: {
          rowCount: patients.length,
          statusExcludedPhi: true,
        } satisfies Prisma.InputJsonObject,
      },
    });

    const dateTag = new Date().toISOString().slice(0, 10);
    return {
      filename: `naillix-patients-summary-${dateTag}.csv`,
      csv: lines.join('\r\n') + '\r\n',
      rowCount: patients.length,
    };
  }
}

export { PaymentStatus };
