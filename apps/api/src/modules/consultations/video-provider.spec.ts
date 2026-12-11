import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { ConfigService } from '@nestjs/config';
import { TokenVerifier } from 'livekit-server-sdk';
import { LiveKitProvider } from './video-provider';
const key = 'synthetic',
  secret = 'x'.repeat(48);
function provider(api: string): LiveKitProvider {
  return new LiveKitProvider(
    new ConfigService({
      LIVEKIT_API_KEY: key,
      LIVEKIT_API_SECRET: secret,
      LIVEKIT_API_URL: api,
      LIVEKIT_WS_URL: 'ws://127.0.0.1:17984',
      VIDEO_PROVIDER: 'livekit',
    }),
  );
}
describe('LiveKit provider', () => {
  it('fails closed without configuration', async () => {
    await expect(
      new LiveKitProvider(new ConfigService()).ensure('visit', 20),
    ).rejects.toMatchObject({ status: 503 });
  });
  it('signs a scoped short-lived RTC grant without room admin, data or recording permissions', async () => {
    const { token } = await provider('http://localhost').issue('visit-test', 'patient', 30);
    const grant = await new TokenVerifier(key, secret).verify(token);
    expect(grant).toMatchObject({
      sub: 'patient',
      video: { room: 'visit-test', roomJoin: true, canPublishData: false },
    });
    expect(grant.video?.roomAdmin).toBeFalsy();
    expect(grant.video?.roomRecord).toBeFalsy();
  });
  it('bounds a stalled room service call and returns a safe failure', async () => {
    const server = createServer(() => undefined);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    try {
      await expect(
        provider('http://127.0.0.1:' + (server.address() as AddressInfo).port).ensure(
          'fixture',
          30,
        ),
      ).rejects.toMatchObject({ status: 503 });
    } finally {
      server.closeAllConnections();
      await new Promise<void>((r) => server.close(() => r()));
    }
  });
});
