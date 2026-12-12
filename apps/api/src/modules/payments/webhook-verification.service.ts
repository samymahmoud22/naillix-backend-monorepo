import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PrismaService } from '../../common/prisma/prisma.service';
import { financialEvent } from './financial-audit';
import { verifyCallback } from './payment-policy';
@Injectable()
export class WebhookVerificationService {
  constructor(
    private cfg: ConfigService,
    private db: PrismaService,
  ) {}
  async verify(payload: unknown, signature: unknown): Promise<ReturnType<typeof verifyCallback>> {
    try {
      const signed = verifyCallback(payload, signature, this.cfg.get<string>('PAYMOB_HMAC_SECRET'));
      if (
        this.cfg.get('PAYMOB_MODE') === 'disabled' ||
        signed.owner !== Number(this.cfg.get('PAYMOB_OWNER_ID'))
      )
        throw new UnauthorizedException('Invalid payment callback');
      return signed;
    } catch (e) {
      await financialEvent(this.db, 'payment.webhook_rejected', null);
      throw e;
    }
  }
}
