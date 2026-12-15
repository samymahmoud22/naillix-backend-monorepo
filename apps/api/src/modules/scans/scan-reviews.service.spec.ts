import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { ScanReviewActionType, ScanReviewStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { EntitlementService } from '../subscriptions/entitlement.service';
import type { ScanAccess } from './scan-access';
import { ScanReviewsService } from './scan-reviews.service';

const verifiedDoctor: AuthenticatedUser = {
  id: '11111111-1111-4111-8111-111111111111',
  email: 'doctor@naillix.test',
  fullName: 'Dr. Synthetic',
  role: 'doctor',
  status: 'active',
  locale: 'en',
  timezone: 'Africa/Cairo',
  emailVerifiedAt: new Date(),
  doctorVerificationStatus: 'verified',
  sessionId: 'sess-1',
  jti: 'jti-1',
  tokenIssuedAtSec: Math.floor(Date.now() / 1000) - 60,
  tokenExpiresAtSec: Math.floor(Date.now() / 1000) + 900,
};

const unverifiedDoctor: AuthenticatedUser = {
  ...verifiedDoctor,
  doctorVerificationStatus: 'pending',
};

const patientActor: AuthenticatedUser = {
  ...verifiedDoctor,
  id: '22222222-2222-4222-8222-222222222222',
  role: 'patient',
  doctorVerificationStatus: undefined,
};

describe('ScanReviewsService (unit)', () => {
  const txMock = {
    nailScan: {
      findFirst: jest.fn(),
      update: jest.fn(),
    },
    scanReview: {
      create: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
  };

  const dbMock = {
    $transaction: jest.fn((cb: (tx: typeof txMock) => unknown) => Promise.resolve(cb(txMock))),
    nailScan: {
      findFirst: jest.fn(),
      findMany: jest.fn(),
      count: jest.fn(),
    },
    auditLog: {
      create: jest.fn(),
    },
    $queryRaw: jest.fn(),
  } as unknown as PrismaService;

  const accessMock = {
    scope: jest.fn().mockResolvedValue({ id: '33333333-3333-4333-8333-333333333333' }),
  } as unknown as ScanAccess;

  const entitlementsMock = {
    has: jest.fn().mockResolvedValue(true),
  } as unknown as EntitlementService;

  const service = new ScanReviewsService(dbMock, accessMock, entitlementsMock);

  beforeEach(() => {
    jest.clearAllMocks();
    (entitlementsMock.has as jest.Mock).mockResolvedValue(true);
    (accessMock.scope as jest.Mock).mockResolvedValue({
      id: '33333333-3333-4333-8333-333333333333',
    });
  });

  it('rejects non-doctor, unverified doctor, or doctor without Naillix Pro', async () => {
    await expect(
      service.submitReview(patientActor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: 'Observation',
      }),
    ).rejects.toThrow(ForbiddenException);

    await expect(
      service.submitReview(unverifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: 'Observation',
      }),
    ).rejects.toThrow(ForbiddenException);

    (entitlementsMock.has as jest.Mock).mockResolvedValueOnce(false);
    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: 'Observation',
      }),
    ).rejects.toThrow(ForbiddenException);
  });

  it('validates clinical_review requires assessmentText and forbids retakeReasons', async () => {
    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: '   ',
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: 'Clear observation',
        retakeReasons: ['Too blurry'],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('validates retake_request requires at least one documented Figma retake reason tag', async () => {
    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.retake_request,
        retakeReasons: [],
      }),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.retake_request,
        retakeReasons: ['Invented reason' as never],
      }),
    ).rejects.toThrow(BadRequestException);
  });

  it('throws 404 for out-of-scope scan and 409 for non-completed scan', async () => {
    txMock.nailScan.findFirst.mockResolvedValueOnce(null);
    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: 'Observation',
      }),
    ).rejects.toThrow(NotFoundException);

    txMock.nailScan.findFirst.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333',
      processingState: 'processing',
      reviewStatus: ScanReviewStatus.pending,
    });
    await expect(
      service.submitReview(verifiedDoctor, '33333333-3333-4333-8333-333333333333', {
        actionType: ScanReviewActionType.clinical_review,
        assessmentText: 'Observation',
      }),
    ).rejects.toThrow(ConflictException);
  });

  it('updates only reviewStatus (preserving AI inference immutability) and writes audit log', async () => {
    txMock.nailScan.findFirst.mockResolvedValueOnce({
      id: '33333333-3333-4333-8333-333333333333',
      processingState: 'completed',
      reviewStatus: ScanReviewStatus.pending,
    });
    txMock.scanReview.create.mockResolvedValueOnce({
      id: '44444444-4444-4444-8444-444444444444',
      scanId: '33333333-3333-4333-8333-333333333333',
      actionType: ScanReviewActionType.retake_request,
      assessmentText: 'Please retake in daylight.',
      retakeReasons: ['Too blurry', 'Poor lighting'],
      createdAt: new Date('2026-04-20T12:00:00Z'),
      doctor: { id: verifiedDoctor.id, fullName: 'Dr. Synthetic' },
    });

    const result = await service.submitReview(
      verifiedDoctor,
      '33333333-3333-4333-8333-333333333333',
      {
        actionType: ScanReviewActionType.retake_request,
        assessmentText: 'Please retake in daylight.',
        retakeReasons: ['Too blurry', 'Poor lighting'],
      },
    );

    expect(result.reviewStatus).toBe(ScanReviewStatus.retake_requested);
    expect(result.review.retakeReasons).toEqual(['Too blurry', 'Poor lighting']);
    expect(txMock.nailScan.update).toHaveBeenCalledWith({
      where: { id: '33333333-3333-4333-8333-333333333333' },
      data: { reviewStatus: ScanReviewStatus.retake_requested },
    });
    expect(txMock.auditLog.create).toHaveBeenCalledTimes(1);
    const auditCall = (txMock.auditLog.create.mock.calls as unknown[][])[0][0] as {
      data: { action: string; targetType: string; targetId: string };
    };
    expect(auditCall.data.action).toBe('scan.retake_requested');
    expect(auditCall.data.targetType).toBe('nail_scan');
    expect(auditCall.data.targetId).toBe('33333333-3333-4333-8333-333333333333');
  });
});
