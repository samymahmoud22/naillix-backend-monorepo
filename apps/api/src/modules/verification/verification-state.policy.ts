import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import {
  DoctorDocumentType,
  DoctorVerificationStatus,
  DocumentVerificationStatus,
} from '@prisma/client';
import type { AllowedPrivateMimeType } from '../../common/storage/storage.service';

export const REQUIRED_VERIFICATION_DOC_TYPES: readonly DoctorDocumentType[] = [
  DoctorDocumentType.medical_license,
  DoctorDocumentType.national_id,
  DoctorDocumentType.specialty_certificate,
];

/**
 * MIME types allowed per confirmed Figma verification document type.
 * License/specialty certificate primarily PDF (plus image uploads where submitted);
 * National ID primarily JPEG/PNG (plus PDF where submitted).
 */
export const ALLOWED_DOC_MIMES_BY_TYPE: Readonly<
  Record<DoctorDocumentType, readonly AllowedPrivateMimeType[]>
> = {
  [DoctorDocumentType.medical_license]: ['application/pdf', 'image/jpeg', 'image/png'],
  [DoctorDocumentType.national_id]: ['image/jpeg', 'image/png', 'application/pdf'],
  [DoctorDocumentType.specialty_certificate]: ['application/pdf', 'image/jpeg', 'image/png'],
};

export type AdminVerificationDecision = 'approve' | 'request_changes' | 'reject';

export interface ProfileCompletenessInput {
  specialty?: string | null;
  medicalDegree?: string | null;
  university?: string | null;
  licenseNumber?: string | null;
  docs: Array<{ docType: DoctorDocumentType; status: DocumentVerificationStatus }>;
}

@Injectable()
export class VerificationStatePolicy {
  evaluateApplicationReadiness(input: ProfileCompletenessInput): {
    missingProfileFields: string[];
    missingDocTypes: DoctorDocumentType[];
    rejectedDocTypes: DoctorDocumentType[];
    isComplete: boolean;
  } {
    const missingProfileFields: string[] = [];
    if (!input.specialty?.trim()) missingProfileFields.push('specialty');
    if (!input.medicalDegree?.trim()) missingProfileFields.push('medicalDegree');
    if (!input.university?.trim()) missingProfileFields.push('university');
    if (!input.licenseNumber?.trim()) missingProfileFields.push('licenseNumber');

    const docsByType = new Map(input.docs.map((d) => [d.docType, d.status]));
    const missingDocTypes = REQUIRED_VERIFICATION_DOC_TYPES.filter((t) => !docsByType.has(t));
    const rejectedDocTypes = REQUIRED_VERIFICATION_DOC_TYPES.filter(
      (t) => docsByType.get(t) === DocumentVerificationStatus.rejected,
    );

    return {
      missingProfileFields,
      missingDocTypes,
      rejectedDocTypes,
      isComplete:
        missingProfileFields.length === 0 &&
        missingDocTypes.length === 0 &&
        rejectedDocTypes.length === 0,
    };
  }

  assertCanModifyDocument(currentStatus: DoctorVerificationStatus): void {
    if (currentStatus === DoctorVerificationStatus.suspended) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'DOCTOR_SUSPENDED',
        message: 'Suspended doctor accounts cannot upload or modify verification documents',
      });
    }

    if (currentStatus === DoctorVerificationStatus.verified) {
      throw new ConflictException({
        statusCode: 409,
        error: 'ALREADY_VERIFIED',
        message:
          'Verified doctors cannot modify approved credentials directly; administrative re-review is required',
      });
    }
  }

  assertCanSubmit(params: {
    currentStatus: DoctorVerificationStatus;
    verificationSubmittedAt: Date | null;
    profile: ProfileCompletenessInput;
  }): void {
    if (params.currentStatus === DoctorVerificationStatus.suspended) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'DOCTOR_SUSPENDED',
        message: 'Suspended doctor accounts cannot submit verification applications',
      });
    }

    if (params.currentStatus === DoctorVerificationStatus.verified) {
      throw new ConflictException({
        statusCode: 409,
        error: 'ALREADY_VERIFIED',
        message: 'Doctor account is already verified',
      });
    }

    if (
      params.currentStatus === DoctorVerificationStatus.changes_requested ||
      params.currentStatus === DoctorVerificationStatus.rejected
    ) {
      throw new ConflictException({
        statusCode: 409,
        error: 'USE_RESUBMIT_ENDPOINT',
        message:
          'Application requires resubmission after updating documents; call /doctors/me/verification/resubmit',
      });
    }

    if (params.verificationSubmittedAt !== null) {
      throw new ConflictException({
        statusCode: 409,
        error: 'DUPLICATE_SUBMISSION',
        message: 'Verification application has already been submitted and is pending admin review',
      });
    }

    const readiness = this.evaluateApplicationReadiness(params.profile);
    if (!readiness.isComplete) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'INCOMPLETE_APPLICATION',
        message:
          'Complete required professional details and upload all 3 documents before submitting',
        missingProfileFields: readiness.missingProfileFields,
        missingDocTypes: readiness.missingDocTypes,
      });
    }
  }

  assertCanResubmit(params: {
    currentStatus: DoctorVerificationStatus;
    profile: ProfileCompletenessInput;
  }): void {
    if (params.currentStatus === DoctorVerificationStatus.suspended) {
      throw new ForbiddenException({
        statusCode: 403,
        error: 'DOCTOR_SUSPENDED',
        message: 'Suspended doctor accounts cannot resubmit verification applications',
      });
    }

    if (params.currentStatus === DoctorVerificationStatus.verified) {
      throw new ConflictException({
        statusCode: 409,
        error: 'ALREADY_VERIFIED',
        message: 'Doctor account is already verified',
      });
    }

    if (params.currentStatus === DoctorVerificationStatus.pending) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'INVALID_STATE_TRANSITION',
        message: 'Only applications in changes_requested or rejected status can be resubmitted',
      });
    }

    const readiness = this.evaluateApplicationReadiness(params.profile);
    if (
      readiness.missingProfileFields.length > 0 ||
      readiness.missingDocTypes.length > 0 ||
      readiness.rejectedDocTypes.length > 0
    ) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'INCOMPLETE_RESUBMISSION',
        message:
          'Ensure all required profile fields are complete and any rejected documents are replaced before resubmitting',
        missingProfileFields: readiness.missingProfileFields,
        missingDocTypes: readiness.missingDocTypes,
        rejectedDocTypes: readiness.rejectedDocTypes,
      });
    }
  }

  resolveAdminDecisionTransition(params: {
    currentStatus: DoctorVerificationStatus;
    verificationSubmittedAt: Date | null;
    decision: AdminVerificationDecision;
    reason?: string;
    profile: ProfileCompletenessInput;
  }): DoctorVerificationStatus {
    if (params.currentStatus === DoctorVerificationStatus.suspended) {
      throw new ConflictException({
        statusCode: 409,
        error: 'DOCTOR_SUSPENDED',
        message: 'Cannot review a suspended doctor application',
      });
    }

    if (!params.verificationSubmittedAt) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'APPLICATION_NOT_SUBMITTED',
        message: 'Doctor has not submitted a verification application for review yet',
      });
    }

    if (params.decision === 'approve') {
      if (params.currentStatus === DoctorVerificationStatus.verified) {
        throw new ConflictException({
          statusCode: 409,
          error: 'ALREADY_VERIFIED',
          message: 'Doctor application has already been approved',
        });
      }

      if (params.currentStatus === DoctorVerificationStatus.rejected) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'INVALID_STATE_TRANSITION',
          message:
            'Rejected applications cannot be approved directly without doctor document resubmission',
        });
      }

      const readiness = this.evaluateApplicationReadiness(params.profile);
      if (!readiness.isComplete) {
        throw new BadRequestException({
          statusCode: 400,
          error: 'INCOMPLETE_APPLICATION',
          message:
            'Cannot approve incomplete verification application; missing or rejected requirements remain',
          missingProfileFields: readiness.missingProfileFields,
          missingDocTypes: readiness.missingDocTypes,
          rejectedDocTypes: readiness.rejectedDocTypes,
        });
      }

      return DoctorVerificationStatus.verified;
    }

    if (!params.reason || params.reason.trim().length < 3) {
      throw new BadRequestException({
        statusCode: 400,
        error: 'REASON_REQUIRED',
        message: 'A descriptive reason is required when requesting changes or rejecting',
      });
    }

    if (params.decision === 'request_changes') {
      return DoctorVerificationStatus.changes_requested;
    }

    return DoctorVerificationStatus.rejected;
  }
}
