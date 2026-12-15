import { createServer, type AddressInfo } from 'node:net';
import type { ConfigService } from '@nestjs/config';
import type { EnvConfig } from '../../common/config/env.validation';
import { validateEnv } from '../../common/config/env.validation';
import {
  ClamAvMalwareScannerAdapter,
  EICAR_TEST_SIGNATURE,
} from '../../common/storage/malware-scanner.port';
import {
  base32Decode,
  base32Encode,
  buildOtpAuthUri,
  generateTotpCodeForStep,
  generateTotpSecret,
  verifyTotpCode,
} from './totp.util';

describe('Phase 16 — TOTP MFA, ClamAV INSTREAM & Env Hardening (unit)', () => {
  it('encodes/decodes Base32 and verifies RFC 6238 TOTP codes with skew window', () => {
    const secret = generateTotpSecret(20);
    expect(base32Encode(base32Decode(secret))).toBe(secret);

    const nowMs = 1_765_000_000_000;
    const step = Math.floor(nowMs / 1000 / 30);
    const code = generateTotpCodeForStep(secret, step);
    expect(code).toMatch(/^\d{6}$/);

    const ok = verifyTotpCode(secret, code, nowMs);
    expect(ok).toEqual({ valid: true, matchedStep: step });

    const invalid = verifyTotpCode(secret, '000000', nowMs);
    expect(invalid.valid).toBe(false);

    const uri = buildOtpAuthUri('Naillix Admin', 'admin@naillix.test', secret);
    expect(uri).toContain(`secret=${secret}`);
    expect(uri).toContain('otpauth://totp/');
  });

  it('detects harmless EICAR test signature and enforces ClamAV INSTREAM clean/infected/fail-closed', async () => {
    // 1. EICAR detection without daemon
    const localAdapter = new ClamAvMalwareScannerAdapter();
    const eicarResult = await localAdapter.scanBuffer(
      Buffer.from(`%PDF-1.4\n${EICAR_TEST_SIGNATURE}\n%%EOF`, 'ascii'),
    );
    expect(eicarResult).toMatchObject({
      scanned: true,
      status: 'infected',
      signature: 'EICAR-Test-Signature',
    });

    // 2. Mock local TCP ClamAV daemon supporting zPING & zINSTREAM
    let replyMode: 'ok' | 'found' = 'ok';
    const tcpServer = createServer((socket) => {
      let received = Buffer.alloc(0);
      socket.on('data', (chunk) => {
        received = Buffer.concat([received, chunk]);
        if (received.includes('zPING\0')) {
          socket.end('PONG\0');
        } else if (
          received.includes('zINSTREAM\0') &&
          received.subarray(received.length - 4).equals(Buffer.alloc(4))
        ) {
          socket.end(replyMode === 'ok' ? 'stream: OK\0' : 'stream: Win.Test.EICAR_HDB-1 FOUND\0');
        }
      });
    });

    await new Promise<void>((resolve) => tcpServer.listen(0, '127.0.0.1', () => resolve()));
    const port = (tcpServer.address() as AddressInfo).port;

    try {
      const mockConfig = {
        get: (key: string) => {
          if (key === 'CLAMAV_HOST') return '127.0.0.1';
          if (key === 'CLAMAV_PORT') return port;
          if (key === 'CLAMAV_TIMEOUT_MS') return 3000;
          if (key === 'CLAMAV_MAX_BYTES') return 1024 * 1024;
          if (key === 'MALWARE_SCAN_FAIL_CLOSED') return true;
          return undefined;
        },
      } as unknown as ConfigService<EnvConfig, true>;

      const clamAdapter = new ClamAvMalwareScannerAdapter(mockConfig);
      expect(await clamAdapter.checkHealth()).toEqual({ status: 'up', engine: 'clamav' });

      replyMode = 'ok';
      expect(await clamAdapter.scanBuffer(Buffer.from('clean-synthetic-bytes'))).toEqual({
        scanned: true,
        status: 'clean',
        engine: 'clamav',
      });

      replyMode = 'found';
      expect(await clamAdapter.scanBuffer(Buffer.from('flagged-synthetic-bytes'))).toEqual({
        scanned: true,
        status: 'infected',
        engine: 'clamav',
        signature: 'Win.Test.EICAR_HDB-1',
      });
    } finally {
      await new Promise<void>((resolve) => tcpServer.close(() => resolve()));
    }

    // 3. Fail-closed when configured ClamAV port is unreachable
    const closedConfig = {
      get: (key: string) => {
        if (key === 'CLAMAV_HOST') return '127.0.0.1';
        if (key === 'CLAMAV_PORT') return port; // closed now
        if (key === 'CLAMAV_TIMEOUT_MS') return 1000;
        if (key === 'CLAMAV_MAX_BYTES') return 1024 * 1024;
        if (key === 'MALWARE_SCAN_FAIL_CLOSED') return true;
        return undefined;
      },
    } as unknown as ConfigService<EnvConfig, true>;
    const unreachableAdapter = new ClamAvMalwareScannerAdapter(closedConfig);
    const unavailableRes = await unreachableAdapter.scanBuffer(Buffer.from('test-bytes'));
    expect(unavailableRes.status).toBe('scanner_unavailable');
  });

  it('rejects wildcard CORS and default dev DB password when NODE_ENV=production', () => {
    const baseProdEnv = {
      NODE_ENV: 'production',
      DATABASE_URL: 'postgresql://naillix_prod:StrongRandomPass#99@db.internal:5432/naillix',
      REDIS_URL: 'rediss://redis.internal:6379/0',
      JWT_ACCESS_SECRET: 'a'.repeat(40),
      JWT_REFRESH_SECRET: 'b'.repeat(40),
      DATA_ENCRYPTION_KEY: 'c'.repeat(40),
      S3_ENDPOINT: 'https://s3.eu-central-1.amazonaws.com',
      S3_BUCKET: 'naillix-prod-private',
      S3_ACCESS_KEY_ID: 'AKIAEXAMPLE',
      S3_SECRET_ACCESS_KEY: 'secret-example-key',
      AI_SERVICE_API_KEY: 'd'.repeat(32),
      PAYMOB_HMAC_SECRET: 'e'.repeat(32),
      API_CORS_ORIGINS: 'https://app.naillix.com',
      ADMIN_MFA_REQUIRED: 'true',
    };

    expect(() => validateEnv({ ...baseProdEnv, API_CORS_ORIGINS: '*' })).toThrow(/Wildcard CORS/i);
    expect(() => validateEnv({ ...baseProdEnv, ADMIN_MFA_REQUIRED: 'false' })).toThrow(
      /ADMIN_MFA_REQUIRED/i,
    );
    expect(() =>
      validateEnv({
        ...baseProdEnv,
        DATABASE_URL: 'postgresql://naillix:naillix_dev_password@db.internal:5432/naillix',
      }),
    ).toThrow(/Default development database credentials/i);
  });
});
