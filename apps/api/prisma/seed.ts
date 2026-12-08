import {
  AiScanStatus,
  DoctorDocumentType,
  DoctorVerificationStatus,
  DocumentVerificationStatus,
  Gender,
  GeneticDiagnosisFlag,
  LocaleCode,
  PlanBillingInterval,
  Prisma,
  PrismaClient,
  ScanReviewStatus,
  SubscriptionStatus,
  UserRole,
  UserStatus,
} from '@prisma/client';

const prisma = new PrismaClient();

/**
 * Safe, idempotent synthetic database seed for local development & QA.
 *
 * SECURITY & PRIVACY INVARIANTS:
 * - Zero real patient/doctor PII (strictly @naillix.test synthetic fixtures).
 * - Zero real passwords, API keys, or raw payment card numbers.
 * - Plan prices are marked `isPriceConfirmed: false` ([PENDING PEND-02])
 *   and stored in the `plans` table rather than hardcoded in business logic.
 */
export async function seedDatabase(client: PrismaClient = prisma): Promise<{
  plansCount: number;
  usersCount: number;
}> {
  const referencePlans: Array<{
    code: string;
    nameEn: string;
    nameAr: string;
    targetRole: UserRole;
    billingInterval: PlanBillingInterval;
    priceEgp: Prisma.Decimal;
    features: string[];
  }> = [
    {
      code: 'naillix_plus_monthly',
      nameEn: 'Naillix Plus · Monthly',
      nameAr: 'Naillix Plus · شهري',
      targetRole: UserRole.patient,
      billingInterval: PlanBillingInterval.monthly,
      priceEgp: new Prisma.Decimal('199.00'),
      features: [
        'Unlimited AI nail scans',
        'Full AI results and scan history',
        'Share scans with doctors',
      ],
    },
    {
      code: 'naillix_plus_yearly',
      nameEn: 'Naillix Plus · Yearly',
      nameAr: 'Naillix Plus · سنوي',
      targetRole: UserRole.patient,
      billingInterval: PlanBillingInterval.yearly,
      priceEgp: new Prisma.Decimal('1790.00'),
      features: [
        'Unlimited AI nail scans',
        'Full AI results and scan history',
        'Share scans with doctors',
        'Priority replies from doctors',
      ],
    },
    {
      code: 'naillix_pro_monthly',
      nameEn: 'Naillix Pro · Monthly',
      nameAr: 'Naillix Pro · شهري',
      targetRole: UserRole.doctor,
      billingInterval: PlanBillingInterval.monthly,
      priceEgp: new Prisma.Decimal('599.00'),
      features: [
        'Receive patient scans for review',
        'Accept and manage consultations',
        'Request clearer photos and message patients',
      ],
    },
    {
      code: 'naillix_pro_yearly',
      nameEn: 'Naillix Pro · Yearly',
      nameAr: 'Naillix Pro · سنوي',
      targetRole: UserRole.doctor,
      billingInterval: PlanBillingInterval.yearly,
      priceEgp: new Prisma.Decimal('5390.00'),
      features: [
        'Receive patient scans for review',
        'Accept and manage consultations',
        'Request clearer photos and message patients',
      ],
    },
    {
      code: 'ai_report_single',
      nameEn: 'Single AI Analysis Report',
      nameAr: 'تقرير تحليل الذكاء الاصطناعي الكامل',
      targetRole: UserRole.patient,
      billingInterval: PlanBillingInterval.one_time,
      priceEgp: new Prisma.Decimal('149.00'),
      features: [
        'One-time unlock for a single nail scan full AI report',
        'Detected conditions with confidence scores and care routine',
      ],
    },
  ];

  const upsertedPlans = await Promise.all(
    referencePlans.map((plan) =>
      client.plan.upsert({
        where: { code: plan.code },
        update: {
          nameEn: plan.nameEn,
          nameAr: plan.nameAr,
          targetRole: plan.targetRole,
          billingInterval: plan.billingInterval,
          priceEgp: plan.priceEgp,
          features: plan.features,
          isActive: true,
          isPriceConfirmed: false,
        },
        create: {
          code: plan.code,
          nameEn: plan.nameEn,
          nameAr: plan.nameAr,
          targetRole: plan.targetRole,
          billingInterval: plan.billingInterval,
          priceEgp: plan.priceEgp,
          currency: 'EGP',
          features: plan.features,
          isActive: true,
          isPriceConfirmed: false,
        },
      }),
    ),
  );

  const proMonthlyPlan = upsertedPlans.find((p) => p.code === 'naillix_pro_monthly');
  if (!proMonthlyPlan) {
    throw new Error('Expected naillix_pro_monthly plan to exist after seed upsert');
  }

  // 1. Synthetic Admin User
  const adminUser = await client.user.upsert({
    where: { email: 'admin.synthetic@naillix.test' },
    update: {
      fullName: 'Synthetic System Admin',
      role: UserRole.admin,
      status: UserStatus.active,
    },
    create: {
      email: 'admin.synthetic@naillix.test',
      passwordHash: null, // No hardcoded password hash; set via Phase 03 auth flow
      role: UserRole.admin,
      fullName: 'Synthetic System Admin',
      locale: LocaleCode.en,
      timezone: 'Africa/Cairo',
      status: UserStatus.active,
      emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      notificationPreference: {
        create: {
          adminAlerts: {
            newDoctorApplications: true,
            failedPayments: true,
            settlementReminders: true,
            refundRequests: true,
          },
        },
      },
    },
  });

  // 2. Synthetic Verified Doctor User
  const verifiedDoctor = await client.user.upsert({
    where: { email: 'doctor.verified.synthetic@naillix.test' },
    update: {
      fullName: 'Dr. Synthetic Dermatologist',
      role: UserRole.doctor,
      status: UserStatus.active,
    },
    create: {
      email: 'doctor.verified.synthetic@naillix.test',
      passwordHash: null,
      role: UserRole.doctor,
      fullName: 'Dr. Synthetic Dermatologist',
      phone: '+201000000001',
      locale: LocaleCode.en,
      timezone: 'Africa/Cairo',
      status: UserStatus.active,
      emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      notificationPreference: {
        create: {},
      },
    },
  });

  await client.doctorProfile.upsert({
    where: { userId: verifiedDoctor.id },
    update: {
      verificationStatus: DoctorVerificationStatus.verified,
    },
    create: {
      userId: verifiedDoctor.id,
      dateOfBirth: new Date('1985-04-15'),
      gender: Gender.female,
      specialty: 'Dermatology',
      bio: 'Synthetic dermatology fixture for automated QA and local development.',
      yearsExperience: 10,
      medicalDegree: 'MSc in Dermatology',
      university: 'Synthetic Medical University',
      licenseNumber: 'SYN-LIC-2026-001',
      licenseExpiresAt: new Date('2028-12-31'),
      verificationStatus: DoctorVerificationStatus.verified,
      verificationSubmittedAt: new Date('2026-01-01T12:00:00.000Z'),
      verificationReviewedAt: new Date('2026-01-02T10:00:00.000Z'),
      verifiedAt: new Date('2026-01-02T10:00:00.000Z'),
      clinicName: 'Synthetic Dermatology Clinic',
      clinicCity: 'Cairo',
      clinicAddress: '100 Synthetic Corridor, Maadi, Cairo',
      videoFeeEgp: new Prisma.Decimal('250.00'),
      chatFeeEgp: new Prisma.Decimal('250.00'),
      clinicFeeEgp: new Prisma.Decimal('500.00'),
      sessionDurationMin: 30,
      payoutBankLast4: '4821',
      ratingAvg: new Prisma.Decimal('4.90'),
      ratingCount: 12,
    },
  });

  // Ensure idempotent doctor documents & availability for verified doctor
  const existingDocsCount = await client.doctorDocument.count({
    where: { doctorId: verifiedDoctor.id },
  });
  if (existingDocsCount === 0) {
    await client.doctorDocument.createMany({
      data: [
        {
          doctorId: verifiedDoctor.id,
          docType: DoctorDocumentType.medical_license,
          fileUrl: 'synthetic/doctor-docs/license-001.pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 512000,
          status: DocumentVerificationStatus.approved,
        },
        {
          doctorId: verifiedDoctor.id,
          docType: DoctorDocumentType.national_id,
          fileUrl: 'synthetic/doctor-docs/national-id-001.jpg',
          mimeType: 'image/jpeg',
          fileSizeBytes: 340000,
          status: DocumentVerificationStatus.approved,
        },
        {
          doctorId: verifiedDoctor.id,
          docType: DoctorDocumentType.specialty_certificate,
          fileUrl: 'synthetic/doctor-docs/specialty-cert-001.pdf',
          mimeType: 'application/pdf',
          fileSizeBytes: 620000,
          status: DocumentVerificationStatus.approved,
        },
      ],
    });
  }

  const existingAvailCount = await client.doctorAvailability.count({
    where: { doctorId: verifiedDoctor.id },
  });
  if (existingAvailCount === 0) {
    // Sun (0), Tue (2), Thu (4) 16:00 - 21:00
    await client.doctorAvailability.createMany({
      data: [0, 2, 4].map((day) => ({
        doctorId: verifiedDoctor.id,
        dayOfWeek: day,
        startTime: new Date('1970-01-01T16:00:00.000Z'),
        endTime: new Date('1970-01-01T21:00:00.000Z'),
        isAvailable: true,
      })),
    });
  }

  const existingDoctorSub = await client.subscription.findFirst({
    where: { userId: verifiedDoctor.id, status: SubscriptionStatus.active },
  });
  if (!existingDoctorSub) {
    const tokenizedCard = await client.paymentMethodRecord.create({
      data: {
        userId: verifiedDoctor.id,
        provider: 'paymob',
        paymobToken: 'tok_synthetic_test_only_do_not_use_in_prod',
        cardBrand: 'Visa',
        last4: '4242',
        expiryMonth: 12,
        expiryYear: 2028,
        isDefault: true,
      },
    });

    await client.subscription.create({
      data: {
        userId: verifiedDoctor.id,
        planId: proMonthlyPlan.id,
        planCode: proMonthlyPlan.code,
        status: SubscriptionStatus.active,
        paymentMethodId: tokenizedCard.id,
        currentPeriodStart: new Date('2026-12-01T00:00:00.000Z'),
        currentPeriodEnd: new Date('2027-01-01T00:00:00.000Z'),
      },
    });
  }

  // 3. Synthetic Pending Doctor User
  const pendingDoctor = await client.user.upsert({
    where: { email: 'doctor.pending.synthetic@naillix.test' },
    update: {
      fullName: 'Dr. Synthetic Applicant',
      role: UserRole.doctor,
    },
    create: {
      email: 'doctor.pending.synthetic@naillix.test',
      passwordHash: null,
      role: UserRole.doctor,
      fullName: 'Dr. Synthetic Applicant',
      locale: LocaleCode.ar,
      timezone: 'Africa/Cairo',
      status: UserStatus.active,
    },
  });

  await client.doctorProfile.upsert({
    where: { userId: pendingDoctor.id },
    update: {},
    create: {
      userId: pendingDoctor.id,
      specialty: 'Dermatology',
      yearsExperience: 4,
      verificationStatus: DoctorVerificationStatus.pending,
    },
  });

  // 4. Synthetic Patient User + Sample Synthetic Scan
  const patientUser = await client.user.upsert({
    where: { email: 'patient.synthetic@naillix.test' },
    update: {
      fullName: 'Synthetic Demo Patient',
      role: UserRole.patient,
    },
    create: {
      email: 'patient.synthetic@naillix.test',
      passwordHash: null,
      role: UserRole.patient,
      fullName: 'Synthetic Demo Patient',
      locale: LocaleCode.en,
      timezone: 'Africa/Cairo',
      status: UserStatus.active,
      emailVerifiedAt: new Date('2026-01-01T00:00:00.000Z'),
      notificationPreference: {
        create: {},
      },
    },
  });

  await client.patientProfile.upsert({
    where: { userId: patientUser.id },
    update: {},
    create: {
      userId: patientUser.id,
      dateOfBirth: new Date('1995-06-20'),
      gender: Gender.male,
      allergies: ['SyntheticAllergenExample'],
      medicalConditions: [],
      inheritedConditions: [],
      notesForDoctor: 'Synthetic test record — contains zero real medical data.',
    },
  });

  const existingScan = await client.nailScan.findFirst({
    where: { patientId: patientUser.id },
  });
  if (!existingScan) {
    await client.nailScan.create({
      data: {
        patientId: patientUser.id,
        symptoms: ['discoloration'],
        geneticDiagnosisFlag: GeneticDiagnosisFlag.no,
        patientNote: 'Synthetic demo scan note for development testing.',
        aiStatus: AiScanStatus.monitor,
        aiConfidence: new Prisma.Decimal('86.00'),
        aiFindings: [
          {
            condition: 'synthetic_sample_finding',
            matchPercent: 82,
            disclaimer:
              'AI-generated results are informational and do not replace professional medical advice.',
          },
        ],
        isReportUnlocked: false,
        reviewStatus: ScanReviewStatus.pending,
        images: {
          create: [
            {
              imageUrl: 'synthetic/scans/sample-nail-01.jpg',
              nailLabel: 'Right index finger',
              qualityChecks: { lighting: 'ok', focus: 'ok', distance: 'ok' },
              sortOrder: 1,
            },
            {
              imageUrl: 'synthetic/scans/sample-nail-02.jpg',
              nailLabel: 'Right index finger (angle 2)',
              qualityChecks: { lighting: 'ok', focus: 'ok', distance: 'ok' },
              sortOrder: 2,
            },
          ],
        },
      },
    });
  }

  await client.auditLog.create({
    data: {
      actorId: adminUser.id,
      actorRole: UserRole.admin,
      action: 'system.seed_executed',
      targetType: 'system',
      metadata: { syntheticOnly: true, plansSeeded: upsertedPlans.length },
    },
  });

  return {
    plansCount: upsertedPlans.length,
    usersCount: 4,
  };
}

async function main(): Promise<void> {
  const summary = await seedDatabase(prisma);
  process.stdout.write(
    `Synthetic seed completed: ${summary.plansCount} plans, ${summary.usersCount} synthetic users.\n`,
  );
}

if (require.main === module) {
  main()
    .catch((err: unknown) => {
      process.stderr.write(`Seed failed: ${err instanceof Error ? err.message : String(err)}\n`);
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
