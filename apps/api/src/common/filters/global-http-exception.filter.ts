import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { Request, Response } from 'express';
import { REQUEST_ID_HEADER } from '../logger/logger.module';

export interface ErrorResponsePayload {
  statusCode: number;
  errorCode: string;
  message: string;
  details?: string[];
  timestamp: string;
  path: string;
  requestId: string;
}

@Catch()
export class GlobalHttpExceptionFilter implements ExceptionFilter {
  private readonly logger = new Logger(GlobalHttpExceptionFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request & { id?: string | number }>();

    const { statusCode, errorCode, message, details } = this.resolveException(exception);

    const headerReqId = request.headers[REQUEST_ID_HEADER];
    const requestId =
      request.id !== undefined
        ? String(request.id)
        : typeof headerReqId === 'string'
          ? headerReqId
          : 'unknown';

    if (
      statusCode >= 500 &&
      /^\/api\/v1\/(?:scans|consultations|video|conversations|payments|billing|subscriptions|doctors\/me\/(?:bank|earnings|payments|settlements)|admin|notifications)(?:[/?]|$)/.test(
        request.url ?? '',
      )
    ) {
      this.logger.error(`Private resource request failed (${statusCode})`);
    } else if (statusCode >= 500) {
      this.logger.error(
        `Unhandled exception on ${request.method} ${request.url} [requestId=${requestId}]`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    const payload: ErrorResponsePayload = {
      statusCode,
      errorCode,
      message,
      ...(details && details.length > 0 ? { details } : {}),
      timestamp: new Date().toISOString(),
      path: request.originalUrl?.includes('/payments/paymob/webhook')
        ? request.originalUrl.split('?')[0]
        : request.originalUrl || request.url,
      requestId,
    };

    response.status(statusCode).json(payload);
  }

  private resolveException(exception: unknown): {
    statusCode: number;
    errorCode: string;
    message: string;
    details?: string[];
  } {
    if (exception instanceof Prisma.PrismaClientKnownRequestError) {
      return this.mapPrismaError(exception);
    }

    if (exception instanceof HttpException) {
      const statusCode = exception.getStatus();
      const meta = this.extractHttpExceptionMetadata(exception, statusCode);
      return { statusCode, ...meta };
    }

    if (
      exception &&
      typeof exception === 'object' &&
      ('type' in exception || 'status' in exception)
    ) {
      const errObj = exception as { type?: string; status?: number; statusCode?: number };
      if (
        errObj.type === 'entity.too.large' ||
        errObj.status === 413 ||
        errObj.statusCode === 413
      ) {
        return {
          statusCode: HttpStatus.PAYLOAD_TOO_LARGE,
          errorCode: 'PAYLOAD_TOO_LARGE',
          message: 'Request body exceeds maximum allowed size',
        };
      }
    }

    return {
      statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
      errorCode: 'INTERNAL_SERVER_ERROR',
      message: 'Internal server error',
    };
  }

  private mapPrismaError(error: Prisma.PrismaClientKnownRequestError): {
    statusCode: number;
    errorCode: string;
    message: string;
  } {
    switch (error.code) {
      case 'P2002':
        return {
          statusCode: HttpStatus.CONFLICT,
          errorCode: 'RESOURCE_CONFLICT',
          message: 'A conflicting record already exists for the requested constraint',
        };
      case 'P2003':
        return {
          statusCode: HttpStatus.CONFLICT,
          errorCode: 'FOREIGN_KEY_CONFLICT',
          message: 'Operation violates a relational reference constraint',
        };
      case 'P2025':
        return {
          statusCode: HttpStatus.NOT_FOUND,
          errorCode: 'RESOURCE_NOT_FOUND',
          message: 'Requested database record was not found',
        };
      default:
        return {
          statusCode: HttpStatus.INTERNAL_SERVER_ERROR,
          errorCode: 'DATABASE_ERROR',
          message: 'Internal server error',
        };
    }
  }

  private extractHttpExceptionMetadata(
    exception: HttpException,
    statusCode: number,
  ): { errorCode: string; message: string; details?: string[] } {
    const defaultErrorCode = HttpStatus[statusCode] ?? 'INTERNAL_SERVER_ERROR';
    const res = exception.getResponse();

    if (typeof res === 'string') {
      return { errorCode: defaultErrorCode, message: res };
    }

    if (typeof res === 'object' && res !== null) {
      const body = res as Record<string, unknown>;
      const rawError = typeof body.error === 'string' ? body.error : defaultErrorCode;
      const errorCode = rawError.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

      if (Array.isArray(body.message)) {
        const details = body.message.map((item) => String(item));
        return {
          errorCode,
          message: 'Request validation failed',
          details,
        };
      }

      if (typeof body.message === 'string') {
        return { errorCode, message: body.message };
      }
    }

    return {
      errorCode: defaultErrorCode,
      message: exception.message || 'Unexpected error',
    };
  }
}
