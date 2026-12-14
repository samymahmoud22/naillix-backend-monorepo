import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

export function base32Encode(buffer: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = '';
  for (const byte of buffer) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) {
    output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  }
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.replace(/=+$/g, '').replace(/\s+/g, '').toUpperCase();
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const ch of cleaned) {
    const idx = BASE32_ALPHABET.indexOf(ch);
    if (idx === -1) {
      throw new Error('Invalid Base32 character');
    }
    value = (value << 5) | idx;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 0xff);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function generateTotpSecret(bytesLength = 20): string {
  return base32Encode(randomBytes(bytesLength));
}

/**
 * RFC 6238 / RFC 4226 HMAC-SHA1 6-digit TOTP code for a given 30-second step.
 */
export function generateTotpCodeForStep(base32Secret: string, step: number): string {
  const key = base32Decode(base32Secret);
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(step));
  const digest = createHmac('sha1', key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const binary =
    ((digest[offset] & 0x7f) << 24) |
    ((digest[offset + 1] & 0xff) << 16) |
    ((digest[offset + 2] & 0xff) << 8) |
    (digest[offset + 3] & 0xff);
  return String(binary % 1_000_000).padStart(6, '0');
}

export function verifyTotpCode(
  base32Secret: string,
  candidateCode: string,
  nowMs = Date.now(),
  periodSec = 30,
  windowSkew = 1,
): { valid: boolean; matchedStep: number | null } {
  if (!/^\d{6}$/.test(candidateCode)) {
    return { valid: false, matchedStep: null };
  }
  const currentStep = Math.floor(nowMs / 1000 / periodSec);
  const candidateBuf = Buffer.from(candidateCode, 'utf8');

  for (let delta = -windowSkew; delta <= windowSkew; delta += 1) {
    const step = currentStep + delta;
    if (step < 0) continue;
    const expected = generateTotpCodeForStep(base32Secret, step);
    const expectedBuf = Buffer.from(expected, 'utf8');
    if (timingSafeEqual(expectedBuf, candidateBuf)) {
      return { valid: true, matchedStep: step };
    }
  }
  return { valid: false, matchedStep: null };
}

export function buildOtpAuthUri(
  issuer: string,
  accountLabel: string,
  base32Secret: string,
): string {
  const encIssuer = encodeURIComponent(issuer);
  const encLabel = encodeURIComponent(`${issuer}:${accountLabel}`);
  return `otpauth://totp/${encLabel}?secret=${base32Secret}&issuer=${encIssuer}&algorithm=SHA1&digits=6&period=30`;
}
