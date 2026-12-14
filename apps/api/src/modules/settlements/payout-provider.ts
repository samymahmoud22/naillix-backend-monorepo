import { ServiceUnavailableException } from '@nestjs/common';
export interface Transfer {
  reference: string;
  amount: string;
  currency: 'EGP';
  destination: string;
}
export interface Result extends Transfer {
  outcome: 'paid' | 'failed' | 'unknown';
  confirmation?: string;
}
export abstract class PayoutProviderPort {
  abstract readonly enabled: boolean;
  abstract submit(t: Transfer): Promise<Result>;
  abstract inquire(t: Transfer): Promise<Result>;
}
export class DisabledPayoutProvider extends PayoutProviderPort {
  readonly enabled = false;
  submit(): Promise<Result> {
    throw new ServiceUnavailableException('PENDING_PROVIDER_CONFIGURATION');
  }
  inquire(): Promise<Result> {
    throw new ServiceUnavailableException('PENDING_PROVIDER_CONFIGURATION');
  }
}
