import { CustomDecorator, SetMetadata } from '@nestjs/common';

export const REQUIRE_VERIFIED_DOCTOR_KEY = 'requireVerifiedDoctor';

export const RequireVerifiedDoctor = (): CustomDecorator<string> =>
  SetMetadata(REQUIRE_VERIFIED_DOCTOR_KEY, true);
