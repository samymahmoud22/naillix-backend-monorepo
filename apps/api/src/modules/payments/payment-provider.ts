import { Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PaymentChannel } from '@prisma/client';
import { z } from 'zod';
import { transaction, type Transaction } from './payment-policy';
import type { EnvConfig } from '../../common/config/env.validation';
export interface Intention {
  ref: string;
  amount: number;
  integration: number;
  seconds: number;
  email: string;
  name: string;
  phone: string;
}
export abstract class PaymentProviderPort {
  abstract integration(method: PaymentChannel): number;
  abstract create(input: Intention): Promise<{ order: string; url: string }>;
  abstract inquire(ref: string, order: string | null, txn?: string): Promise<Transaction>;
  abstract refund(txn: string, cents: number): Promise<string>;
}
@Injectable()
export class PaymobAdapter extends PaymentProviderPort {
  constructor(private cfg: ConfigService<EnvConfig, true>) {
    super();
  }
  integration(method: PaymentChannel): number {
    const ids = {
      bank_card: 'PAYMOB_INTEGRATION_CARD_ID',
      mobile_wallet: 'PAYMOB_INTEGRATION_WALLET_ID',
      aman: 'PAYMOB_INTEGRATION_AMAN_ID',
      masary: 'PAYMOB_INTEGRATION_MASARY_ID',
      valu: 'PAYMOB_INTEGRATION_VALU_ID',
    } as const;
    const n = Number(this.cfg.get(ids[method]));
    if (this.cfg.get('PAYMOB_MODE') === 'disabled' || !Number.isSafeInteger(n) || n <= 0)
      throw new ServiceUnavailableException('Payment method unavailable');
    return n;
  }
  private async request(path: string, body?: unknown, authorization?: string): Promise<unknown> {
    if (this.cfg.get('PAYMOB_MODE') === 'disabled') throw new ServiceUnavailableException();
    try {
      const r = await fetch('https://accept.paymob.com' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          'Content-Type': 'application/json',
          ...(authorization ? { Authorization: authorization } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) throw Error();
      return (await r.json()) as unknown;
    } catch {
      throw new ServiceUnavailableException('Payment provider unavailable');
    }
  }
  async create(i: Intention): Promise<{ order: string; url: string }> {
    const [first, ...rest] = i.name.trim().split(/\s+/);
    const response = await this.request(
      '/v1/intention/',
      {
        amount: i.amount,
        currency: 'EGP',
        payment_methods: [i.integration],
        special_reference: i.ref,
        expiration: i.seconds,
        notification_url: this.cfg.getOrThrow<string>('PAYMOB_CALLBACK_URL'),
        billing_data: {
          first_name: first,
          last_name: rest.join(' ') || first,
          phone_number: i.phone,
          email: i.email,
        },
      },
      'Token ' + this.cfg.get<string>('PAYMOB_SECRET_KEY'),
    );
    const data = z
      .object({ intention_order_id: z.number().int().positive(), client_secret: z.string().min(1) })
      .parse(response);
    const url = new URL('https://eg.checkout.paymob.com/');
    url.searchParams.set('publicKey', this.cfg.getOrThrow<string>('PAYMOB_PUBLIC_KEY'));
    url.searchParams.set('clientSecret', data.client_secret);
    return { order: String(data.intention_order_id), url: url.toString() };
  }
  async inquire(ref: string, order: string | null, txn?: string): Promise<Transaction> {
    const { token } = z.object({ token: z.string().min(1) }).parse(
      await this.request('/api/auth/tokens', {
        api_key: this.cfg.getOrThrow<string>('PAYMOB_API_KEY'),
      }),
    );
    const raw = txn
      ? await this.request(
          '/api/acceptance/transactions/' + encodeURIComponent(txn),
          undefined,
          'Bearer ' + token,
        )
      : await this.request('/api/ecommerce/orders/transaction_inquiry', {
          auth_token: token,
          ...(order ? { order_id: order } : { merchant_order_id: ref }),
        });
    return transaction.parse(raw);
  }
  async refund(txn: string, cents: number): Promise<string> {
    if (this.cfg.get('PAYMOB_MODE') !== 'sandbox')
      throw new ServiceUnavailableException('Sandbox refund workflow unavailable');
    const response = await this.request(
      '/api/acceptance/void_refund/refund',
      { transaction_id: txn, amount_cents: String(cents) },
      'Token ' + this.cfg.get<string>('PAYMOB_SECRET_KEY'),
    );
    const child = z
      .object({
        id: z.number().int().positive(),
        parent_transaction: z.number().int().positive(),
        is_live: z.literal(false),
        is_refund: z.literal(true),
        amount_cents: z.literal(cents),
        currency: z.literal('EGP'),
      })
      .parse(response);
    if (String(child.parent_transaction) !== txn)
      throw new ServiceUnavailableException('Refund response mismatch');
    return String(child.id);
  }
}
