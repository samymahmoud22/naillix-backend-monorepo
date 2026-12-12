import { ConfigService } from '@nestjs/config';
import { validateEnv } from '../../common/config/env.validation';
import { PaymobAdapter } from './payment-provider';
function jsonBody(body: unknown): unknown {
  if (typeof body !== 'string') throw Error('Expected JSON request');
  return JSON.parse(body) as unknown;
}
describe('Egypt Paymob adapter contract', () => {
  const provider = new PaymobAdapter(
    new ConfigService({
      ...validateEnv({}),
      PAYMOB_MODE: 'sandbox',
      PAYMOB_PUBLIC_KEY: 'synthetic-public',
      PAYMOB_SECRET_KEY: 'synthetic-secret',
      PAYMOB_API_KEY: 'synthetic-api',
      PAYMOB_INTEGRATION_CARD_ID: '19',
      PAYMOB_CALLBACK_URL: 'https://callback.invalid/test',
    }),
  );
  const input = {
    amount: 12345,
    ref: 'synthetic-ref',
    seconds: 60,
    integration: 19,
    email: 'fixture@example.test',
    name: 'Synthetic Patient',
    phone: '01000000000',
  };
  afterEach(() => jest.restoreAllMocks());
  it('posts the server intention and returns a hosted Egypt checkout', async () => {
    const call = jest
      .spyOn(global, 'fetch')
      .mockResolvedValue(
        Response.json({ intention_order_id: 7, client_secret: 'synthetic-client' }),
      );
    expect(provider.integration('bank_card')).toBe(19);
    expect(() => provider.integration('valu')).toThrow();
    const result = await provider.create(input);
    expect(result).toEqual({
      order: '7',
      url: 'https://eg.checkout.paymob.com/?publicKey=synthetic-public&clientSecret=synthetic-client',
    });
    const [url, options] = call.mock.calls[0];
    expect(url).toBe('https://accept.paymob.com/v1/intention/');
    expect(options?.headers).toMatchObject({ Authorization: 'Token synthetic-secret' });
    expect(jsonBody(options?.body)).toMatchObject({
      amount: 12345,
      currency: 'EGP',
      special_reference: 'synthetic-ref',
      payment_methods: [19],
      expiration: 60,
    });
  });
  it('authenticates by transaction ID and rejects incomplete provider evidence', async () => {
    const call = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json({ token: 'synthetic-token' }))
      .mockResolvedValueOnce(Response.json({ id: 12 }));
    await expect(provider.inquire('ref', '70', '12')).rejects.toThrow();
    expect(call.mock.calls[1][0]).toBe('https://accept.paymob.com/api/acceptance/transactions/12');
    expect(call.mock.calls[1][1]?.headers).toMatchObject({
      Authorization: 'Bearer synthetic-token',
    });
  });
  it('recovers unknown orders by merchant reference', async () => {
    const call = jest
      .spyOn(global, 'fetch')
      .mockResolvedValueOnce(Response.json({ token: 'synthetic-token' }))
      .mockResolvedValueOnce(Response.json({}));
    await expect(provider.inquire('stable-ref', null)).rejects.toThrow();
    expect(jsonBody(call.mock.calls[1][1]?.body)).toEqual({
      auth_token: 'synthetic-token',
      merchant_order_id: 'stable-ref',
    });
  });
  it('sends one refund request and fails closed on HTTP rejection', async () => {
    const call = jest.spyOn(global, 'fetch').mockResolvedValue(new Response(null, { status: 502 }));
    await expect(provider.refund('12', 50)).rejects.toThrow('Payment provider unavailable');
    expect(call).toHaveBeenCalledTimes(1);
    expect(jsonBody(call.mock.calls[0][1]?.body)).toEqual({
      transaction_id: '12',
      amount_cents: '50',
    });
  });
});
