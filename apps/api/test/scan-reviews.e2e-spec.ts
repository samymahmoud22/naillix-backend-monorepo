import { randomUUID } from 'node:crypto';
import type { Server } from 'node:http';
import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { configureApp } from '../src/app.setup';
import { PrismaService } from '../src/common/prisma/prisma.service';
import { TokenSessionService } from '../src/modules/auth/token-session.service';
import { NotificationEventConsumerService } from '../src/modules/notifications/notification-event-consumer.service';
import { verifiedTestPayment } from './consultation-fixtures';

jest.setTimeout(120000);

describe('TASK-07.2 Standalone Doctor Scan Review & Photo Retake (e2e)', () => {
  let app: INestApplication;
  let db: PrismaService;
  let server: Server;
  let eventConsumer: NotificationEventConsumerService;

  let patientId: string;
  let linkedDoctorId: string;

  let patientToken: string;
  let linkedDoctorToken: string;
  let otherDoctorToken: string;
  let unverifiedDoctorToken: string;

  let completedScanId: string;
  let draftScanId: string;
  let createdPlanId: string | undefined;
  const createdUsers: string[] = [];

  beforeAll(async () => {
    if (new URL(process.env.TEST_DATABASE_URL ?? '').pathname !== '/naillix_test') {
      throw new Error('Isolated naillix_test database required');
    }

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleRef.createNestApplication();
    configureApp(app);
    await app.init();
    server = app.getHttpServer() as Server;
    db = app.get(PrismaService);
    eventConsumer = app.get(NotificationEventConsumerService);
    const sessions = app.get(TokenSessionService);

    const suffix = randomUUID().slice(0, 8);
    const hash = '$argon2id$v=19$m=65536,t=3,p=4$c2FsdHlzYWx0eXNhbHQ$AAAAAAAAAAAAAAAAAAAAAAAAAAA';

    const createUser = async (
      role: 'patient' | 'doctor',
      label: string,
      verifiedDoctor = false,
      withPro = false,
    ): Promise<{ id: string; token: string }> => {
      const user = await db.user.create({
        data: {
          email: `scan-review-${label}-${suffix}@naillix.test`,
          passwordHash: hash,
          fullName: `Synthetic ${label}`,
          role,
          status: 'active',
          emailVerifiedAt: new Date(),
          ...(role === 'patient'
            ? { patientProfile: { create: {} } }
            : {
                doctorProfile: {
                  create: {
                    specialty: 'Dermatology',
                    verificationStatus: verifiedDoctor ? 'verified' : 'pending',
                  },
                },
              }),
        },
      });
      createdUsers.push(user.id);

      if (withPro) {
        let plan = await db.plan.findFirst({ where: { code: 'naillix_pro_monthly' } });
        if (!plan) {
          plan = await db.plan.create({
            data: {
              code: 'naillix_pro_monthly',
              nameEn: 'Naillix Pro Monthly',
              nameAr: 'نايلكس برو شهري',
              targetRole: 'doctor',
              billingInterval: 'monthly',
              priceEgp: 599,
            },
          });
          createdPlanId = plan.id;
        }
        await db.subscription.create({
          data: {
            userId: user.id,
            planId: plan.id,
            planCode: plan.code,
            status: 'active',
            currentPeriodStart: new Date(Date.now() - 86400000),
            currentPeriodEnd: new Date(Date.now() + 86400000 * 30),
          },
        });
      }

      const issued = await sessions.createSessionAndTokens(user, false, {});
      return { id: user.id, token: issued.accessToken };
    };

    const patient = await createUser('patient', 'patient');
    const linkedDoc = await createUser('doctor', 'linked-doc', true, true);
    const otherDoc = await createUser('doctor', 'other-doc', true, true);
    const unverifiedDoc = await createUser('doctor', 'unverified-doc', false, false);

    patientId = patient.id;
    linkedDoctorId = linkedDoc.id;

    patientToken = patient.token;
    linkedDoctorToken = linkedDoc.token;
    otherDoctorToken = otherDoc.token;
    unverifiedDoctorToken = unverifiedDoc.token;

    const completedScan = await db.nailScan.create({
      data: {
        patientId,
        processingState: 'completed',
        aiStatus: 'monitor',
        aiConfidence: 0.87,
        aiFindings: [{ label: 'Synthetic screening observation' }],
        aiRawResponse: {
          images: [
            {
              imageId: randomUUID(),
              result: {
                kind: 'screening',
                model_version: 'border95-70c1decfd5ae',
                label: 'monitor',
                score: 0.87,
              },
            },
          ],
        },
        processedAt: new Date(),
        reviewStatus: 'pending',
      },
      select: { id: true },
    });
    completedScanId = completedScan.id;

    const draftScan = await db.nailScan.create({
      data: {
        patientId,
        processingState: 'draft',
        reviewStatus: 'pending',
      },
      select: { id: true },
    });
    draftScanId = draftScan.id;

    // Link completedScan and draftScan to linkedDoctor via verified paid consultations
    const consultation = await db.consultation.create({
      data: {
        patientId,
        doctorId: linkedDoctorId,
        scanId: completedScanId,
        type: 'video',
        status: 'scheduled',
        scheduledAt: new Date(Date.now() + 86400000),
        durationMin: 30,
        feeEgp: 250,
      },
      select: { id: true },
    });
    await verifiedTestPayment(db, consultation.id);

    const draftConsult = await db.consultation.create({
      data: {
        patientId,
        doctorId: linkedDoctorId,
        scanId: draftScanId,
        type: 'video',
        status: 'scheduled',
        scheduledAt: new Date(Date.now() + 86400000 * 2),
        durationMin: 30,
        feeEgp: 250,
      },
      select: { id: true },
    });
    await verifiedTestPayment(db, draftConsult.id);
  });

  afterAll(async () => {
    if (createdUsers.length > 0) {
      await db.notification.deleteMany({ where: { userId: { in: createdUsers } } });
      await db.auditLog.deleteMany({
        where: {
          OR: [{ actorId: { in: createdUsers } }, { targetId: completedScanId }],
        },
      });
      await db.scanReview.deleteMany({ where: { scanId: { in: [completedScanId, draftScanId] } } });
      await db.payment.deleteMany({ where: { userId: { in: createdUsers } } });
      await db.consultation.deleteMany({ where: { patientId } });
      await db.nailScan.deleteMany({ where: { patientId } });
      await db.subscription.deleteMany({ where: { userId: { in: createdUsers } } });
      await db.refreshToken.deleteMany({ where: { userId: { in: createdUsers } } });
      await db.doctorProfile.deleteMany({ where: { userId: { in: createdUsers } } });
      await db.patientProfile.deleteMany({ where: { userId: { in: createdUsers } } });
      await db.user.deleteMany({ where: { id: { in: createdUsers } } });
    }
    if (createdPlanId) {
      await db.plan.deleteMany({ where: { id: createdPlanId } });
    }
    if (app) await app.close();
  });

  it('enforces doctor role, verification, Pro subscription, and strict clinical scope on pending queue', async () => {
    await request(server)
      .get('/api/v1/doctors/me/scans/pending')
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(403);

    await request(server)
      .get('/api/v1/doctors/me/scans/pending')
      .set('Authorization', `Bearer ${unverifiedDoctorToken}`)
      .expect(403);

    // Unrelated verified Pro doctor sees zero scans (no explicit clinical link)
    const unrelatedRes = await request(server)
      .get('/api/v1/doctors/me/scans/pending')
      .set('Authorization', `Bearer ${otherDoctorToken}`)
      .expect(200);
    const unrelatedBody = unrelatedRes.body as {
      total: number;
      items: Array<{ id: string; reviewStatus: string }>;
    };
    expect(unrelatedBody.items).toHaveLength(0);

    // Linked verified Pro doctor sees the completed scan (and NOT the draft scan)
    const linkedRes = await request(server)
      .get('/api/v1/doctors/me/scans/pending')
      .set('Authorization', `Bearer ${linkedDoctorToken}`)
      .expect(200);
    const linkedBody = linkedRes.body as {
      total: number;
      items: Array<{ id: string; reviewStatus: string }>;
    };
    expect(linkedBody.total).toBe(1);
    expect(linkedBody.items[0].id).toBe(completedScanId);
    expect(linkedBody.items[0].reviewStatus).toBe('pending');
  });

  it('rejects undocumented retake tags, non-completed scans, and out-of-scope doctor reviews', async () => {
    // Out-of-scope verified Pro doctor -> 404 (IDOR protection)
    await request(server)
      .post(`/api/v1/doctors/me/scans/${completedScanId}/review`)
      .set('Authorization', `Bearer ${otherDoctorToken}`)
      .send({
        actionType: 'clinical_review',
        assessmentText: 'Unauthorized attempt',
      })
      .expect(404);

    // Draft scan -> 409 Conflict
    await request(server)
      .post(`/api/v1/doctors/me/scans/${draftScanId}/review`)
      .set('Authorization', `Bearer ${linkedDoctorToken}`)
      .send({
        actionType: 'clinical_review',
        assessmentText: 'Cannot review draft',
      })
      .expect(409);

    // Undocumented retake reason tag -> 400 Bad Request
    await request(server)
      .post(`/api/v1/doctors/me/scans/${completedScanId}/review`)
      .set('Authorization', `Bearer ${linkedDoctorToken}`)
      .send({
        actionType: 'retake_request',
        retakeReasons: ['Unsupported custom tag'],
      })
      .expect(400);
  });

  it('supports photo retake request and clinical review while preserving AI immutability, review history, and notifications', async () => {
    const beforeScan = await db.nailScan.findUniqueOrThrow({
      where: { id: completedScanId },
      select: { aiStatus: true, aiConfidence: true, aiFindings: true, aiRawResponse: true },
    });

    // 1. Submit photo retake request with documented Figma tags
    const retakeRes = await request(server)
      .post(`/api/v1/doctors/me/scans/${completedScanId}/review`)
      .set('Authorization', `Bearer ${linkedDoctorToken}`)
      .send({
        actionType: 'retake_request',
        retakeReasons: ['Too blurry', 'Poor lighting'],
        assessmentText: 'Please capture in bright natural light.',
      })
      .expect(201);

    const retakeBody = retakeRes.body as {
      reviewStatus: string;
      review: { actionType: string; retakeReasons: string[] };
    };
    expect(retakeBody.reviewStatus).toBe('retake_requested');
    expect(retakeBody.review.retakeReasons).toEqual(['Too blurry', 'Poor lighting']);

    // 2. Submit clinical review
    const reviewRes = await request(server)
      .post(`/api/v1/doctors/me/scans/${completedScanId}/review`)
      .set('Authorization', `Bearer ${linkedDoctorToken}`)
      .send({
        actionType: 'clinical_review',
        assessmentText: 'Nail surface reviewed; follow up in 2 weeks if discoloration persists.',
      })
      .expect(201);

    const reviewBody = reviewRes.body as {
      reviewStatus: string;
      review: { actionType: string };
    };
    expect(reviewBody.reviewStatus).toBe('reviewed');
    expect(reviewBody.review.actionType).toBe('clinical_review');

    // 3. Original AI inference fields remain strictly immutable
    const afterScan = await db.nailScan.findUniqueOrThrow({
      where: { id: completedScanId },
      select: {
        aiStatus: true,
        aiConfidence: true,
        aiFindings: true,
        aiRawResponse: true,
        reviewStatus: true,
      },
    });
    expect(afterScan.reviewStatus).toBe('reviewed');
    expect(afterScan.aiStatus).toBe(beforeScan.aiStatus);
    expect(Number(afterScan.aiConfidence)).toBe(Number(beforeScan.aiConfidence));
    expect(afterScan.aiFindings).toEqual(beforeScan.aiFindings);
    expect(afterScan.aiRawResponse).toEqual(beforeScan.aiRawResponse);

    // 4. Patient & linked doctor can read review history; unrelated doctor gets 404
    const patientHistory = await request(server)
      .get(`/api/v1/scans/${completedScanId}/reviews`)
      .set('Authorization', `Bearer ${patientToken}`)
      .expect(200);
    const historyBody = patientHistory.body as {
      reviewStatus: string;
      items: Array<{ actionType: string; retakeReasons: string[] }>;
    };
    expect(historyBody.reviewStatus).toBe('reviewed');
    expect(historyBody.items).toHaveLength(2);
    expect(historyBody.items[0].actionType).toBe('clinical_review');
    expect(historyBody.items[1].actionType).toBe('retake_request');
    expect(historyBody.items[1].retakeReasons).toEqual(['Too blurry', 'Poor lighting']);

    await request(server)
      .get(`/api/v1/scans/${completedScanId}/reviews`)
      .set('Authorization', `Bearer ${otherDoctorToken}`)
      .expect(404);

    // 5. Durable audit events trigger privacy-preserving patient notifications
    await eventConsumer.processPendingEvents(
      { enqueueDelivery: () => Promise.resolve() },
      new Date(Date.now() - 60000),
      200,
    );
    const patientNotifications = await db.notification.findMany({
      where: {
        userId: patientId,
        templateKey: { in: ['scan.retake_requested', 'scan.reviewed'] },
      },
      select: { templateKey: true, body: true },
    });
    const keys = patientNotifications.map((n) => n.templateKey).sort();
    expect(keys).toEqual(['scan.retake_requested', 'scan.reviewed']);
    for (const n of patientNotifications) {
      // Never leak clinical assessment text into notification body
      expect(n.body).not.toContain('discoloration');
      expect(n.body).not.toContain('bright natural light');
    }
  });
});
