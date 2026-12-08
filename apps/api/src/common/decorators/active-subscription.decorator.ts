import { CustomDecorator, SetMetadata } from '@nestjs/common';

export const REQUIRE_ACTIVE_SUBSCRIPTION_KEY = 'requireActiveSubscription';

/**
 * Requires the authenticated user to hold an active (or canceled within currentPeriodEnd)
 * subscription. Optionally restricts to specific plan code prefixes (e.g., 'naillix_plus', 'naillix_pro').
 */
export const RequireActiveSubscription = (...planCodePrefixes: string[]): CustomDecorator<string> =>
  SetMetadata(REQUIRE_ACTIVE_SUBSCRIPTION_KEY, planCodePrefixes);
