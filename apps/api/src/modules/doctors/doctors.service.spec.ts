import { BadRequestException } from '@nestjs/common';
import type { IAvatarObjectStoragePort } from '../../common/storage/avatar-storage.port';
import type { PrismaService } from '../../common/prisma/prisma.service';
import type { AuthorizationPolicyService } from '../../common/policies/authorization-policy.service';
import { DoctorsService } from './doctors.service';

describe('DoctorsService (unit)', () => {
  let service: DoctorsService;

  beforeEach(() => {
    service = new DoctorsService(
      {} as PrismaService,
      {} as AuthorizationPolicyService,
      {} as IAvatarObjectStoragePort,
    );
  });

  describe('validateAvailabilitySlots', () => {
    it('accepts valid non-overlapping slots across days including contiguous back-to-back windows', () => {
      expect(() =>
        service.validateAvailabilitySlots([
          { dayOfWeek: 0, startTime: '09:00', endTime: '12:00', isAvailable: true },
          { dayOfWeek: 0, startTime: '12:00', endTime: '15:00', isAvailable: true },
          { dayOfWeek: 2, startTime: '18:00', endTime: '21:30', isAvailable: false },
        ]),
      ).not.toThrow();
    });

    it('rejects slots where endTime is before or equal to startTime', () => {
      expect(() =>
        service.validateAvailabilitySlots([
          { dayOfWeek: 1, startTime: '14:00', endTime: '14:00', isAvailable: true },
        ]),
      ).toThrow(BadRequestException);

      expect(() =>
        service.validateAvailabilitySlots([
          { dayOfWeek: 1, startTime: '16:00', endTime: '15:00', isAvailable: true },
        ]),
      ).toThrow(BadRequestException);
    });

    it('rejects exact duplicate availability slots on the same day', () => {
      expect(() =>
        service.validateAvailabilitySlots([
          { dayOfWeek: 3, startTime: '10:00', endTime: '13:00', isAvailable: true },
          { dayOfWeek: 3, startTime: '10:00', endTime: '13:00', isAvailable: false },
        ]),
      ).toThrow(BadRequestException);
    });

    it('rejects overlapping intervals on the same day with OVERLAPPING_AVAILABILITY code', () => {
      let caughtError: unknown;
      try {
        service.validateAvailabilitySlots([
          { dayOfWeek: 4, startTime: '10:00', endTime: '14:00', isAvailable: true },
          { dayOfWeek: 4, startTime: '13:30', endTime: '16:00', isAvailable: true },
        ]);
      } catch (error) {
        caughtError = error;
      }

      expect(caughtError).toBeInstanceOf(BadRequestException);
      expect((caughtError as BadRequestException).getResponse()).toMatchObject({
        statusCode: 400,
        error: 'OVERLAPPING_AVAILABILITY',
      });
    });
  });
});
