import { BadRequestException, ConflictException, ForbiddenException } from '@nestjs/common';
import {
  DoctorDocumentType,
  DoctorVerificationStatus,
  DocumentVerificationStatus,
} from '@prisma/client';
import {
  REQUIRED_VERIFICATION_DOC_TYPES,
  VerificationStatePolicy,
} from './verification-state.policy';

describe('VerificationStatePolicy (unit)', () => {
  const policy = new VerificationStatePolicy();

  const completeProfile = {
    specialty: 'Dermatology',
    medicalDegree: 'MSc in Dermatology',
    university: 'Cairo University',
    licenseNumber: 'EG-MED-9001',
    docs: REQUIRED_VERIFICATION_DOC_TYPES.map((docType) => ({
      docType,
      status: DocumentVerificationStatus.pending,
    })),
  };

  it('evaluates incomplete profile fields, missing documents, and rejected documents accurately', () => {
    const partial = policy.evaluateApplicationReadiness({
      specialty: 'Dermatology',
      medicalDegree: null,
      university: 'Cairo University',
      licenseNumber: '',
      docs: [
        {
          docType: DoctorDocumentType.medical_license,
          status: DocumentVerificationStatus.rejected,
        },
      ],
    });

    expect(partial.isComplete).toBe(false);
    expect(partial.missingProfileFields).toEqual(['medicalDegree', 'licenseNumber']);
    expect(partial.missingDocTypes).toEqual([
      DoctorDocumentType.national_id,
      DoctorDocumentType.specialty_certificate,
    ]);
    expect(partial.rejectedDocTypes).toEqual([DoctorDocumentType.medical_license]);

    const ready = policy.evaluateApplicationReadiness(completeProfile);
    expect(ready).toEqual({
      isComplete: true,
      missingProfileFields: [],
      missingDocTypes: [],
      rejectedDocTypes: [],
    });
  });

  it('blocks document modification when verified or suspended, and allows pending/changes_requested/rejected', () => {
    expect(() => policy.assertCanModifyDocument(DoctorVerificationStatus.pending)).not.toThrow();
    expect(() =>
      policy.assertCanModifyDocument(DoctorVerificationStatus.changes_requested),
    ).not.toThrow();
    expect(() => policy.assertCanModifyDocument(DoctorVerificationStatus.rejected)).not.toThrow();

    expect(() => policy.assertCanModifyDocument(DoctorVerificationStatus.verified)).toThrow(
      ConflictException,
    );
    expect(() => policy.assertCanModifyDocument(DoctorVerificationStatus.suspended)).toThrow(
      ForbiddenException,
    );
  });

  it('validates initial submission, rejects incomplete applications and duplicate submissions', () => {
    expect(() =>
      policy.assertCanSubmit({
        currentStatus: DoctorVerificationStatus.pending,
        verificationSubmittedAt: null,
        profile: completeProfile,
      }),
    ).not.toThrow();

    expect(() =>
      policy.assertCanSubmit({
        currentStatus: DoctorVerificationStatus.pending,
        verificationSubmittedAt: new Date(),
        profile: completeProfile,
      }),
    ).toThrow(ConflictException);

    expect(() =>
      policy.assertCanSubmit({
        currentStatus: DoctorVerificationStatus.pending,
        verificationSubmittedAt: null,
        profile: { ...completeProfile, licenseNumber: null },
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      policy.assertCanSubmit({
        currentStatus: DoctorVerificationStatus.rejected,
        verificationSubmittedAt: new Date(),
        profile: completeProfile,
      }),
    ).toThrow(ConflictException);
  });

  it('validates resubmission rules and enforces replacing rejected documents first', () => {
    expect(() =>
      policy.assertCanResubmit({
        currentStatus: DoctorVerificationStatus.pending,
        profile: completeProfile,
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      policy.assertCanResubmit({
        currentStatus: DoctorVerificationStatus.changes_requested,
        profile: {
          ...completeProfile,
          docs: [
            {
              docType: DoctorDocumentType.medical_license,
              status: DocumentVerificationStatus.approved,
            },
            {
              docType: DoctorDocumentType.national_id,
              status: DocumentVerificationStatus.rejected,
            },
            {
              docType: DoctorDocumentType.specialty_certificate,
              status: DocumentVerificationStatus.approved,
            },
          ],
        },
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      policy.assertCanResubmit({
        currentStatus: DoctorVerificationStatus.rejected,
        profile: completeProfile,
      }),
    ).not.toThrow();
  });

  it('enforces strict admin transition guards against unsubmitted, duplicate, incomplete, and invalid decisions', () => {
    expect(() =>
      policy.resolveAdminDecisionTransition({
        currentStatus: DoctorVerificationStatus.pending,
        verificationSubmittedAt: null,
        decision: 'approve',
        profile: completeProfile,
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      policy.resolveAdminDecisionTransition({
        currentStatus: DoctorVerificationStatus.verified,
        verificationSubmittedAt: new Date(),
        decision: 'approve',
        profile: completeProfile,
      }),
    ).toThrow(ConflictException);

    expect(() =>
      policy.resolveAdminDecisionTransition({
        currentStatus: DoctorVerificationStatus.rejected,
        verificationSubmittedAt: new Date(),
        decision: 'approve',
        profile: completeProfile,
      }),
    ).toThrow(BadRequestException);

    expect(() =>
      policy.resolveAdminDecisionTransition({
        currentStatus: DoctorVerificationStatus.pending,
        verificationSubmittedAt: new Date(),
        decision: 'reject',
        reason: '',
        profile: completeProfile,
      }),
    ).toThrow(BadRequestException);

    expect(
      policy.resolveAdminDecisionTransition({
        currentStatus: DoctorVerificationStatus.pending,
        verificationSubmittedAt: new Date(),
        decision: 'approve',
        profile: completeProfile,
      }),
    ).toBe(DoctorVerificationStatus.verified);

    expect(
      policy.resolveAdminDecisionTransition({
        currentStatus: DoctorVerificationStatus.verified,
        verificationSubmittedAt: new Date(),
        decision: 'request_changes',
        reason: 'License expired; please submit renewed PDF',
        profile: completeProfile,
      }),
    ).toBe(DoctorVerificationStatus.changes_requested);
  });
});
