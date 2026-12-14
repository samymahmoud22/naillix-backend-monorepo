import {
  Injectable,
  ForbiddenException,
  ServiceUnavailableException,
  BadRequestException,
  ConflictException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createCipheriv, randomBytes, createHash } from 'node:crypto';
import { PrismaService } from '../../common/prisma/prisma.service';
import { PasswordService } from '../auth/password.service';
import { event } from './financial-ledger';
import type { BankInput, BankView } from './settlement.dto';
export function validIban(value: string): boolean {
  if (!/^EG[0-9]{27}$/.test(value)) return false;
  return BigInt(value.slice(4) + '1416' + value.slice(2, 4)) % 97n === 1n;
}
export function sealBank(iban: string, userId: string, key: string): string {
  const iv = randomBytes(12),
    cipher = createCipheriv('aes-256-gcm', Buffer.from(key, 'hex'), iv);
  cipher.setAAD(Buffer.from(userId));
  const data = Buffer.concat([cipher.update(iban, 'ascii'), cipher.final()]);
  return [
    'v1',
    iv.toString('base64'),
    cipher.getAuthTag().toString('base64'),
    data.toString('base64'),
  ].join('.');
}
export function destination(encrypted: string | null): string | null {
  return encrypted &&
    /^v1\.[a-zA-Z0-9+/]{16}\.[a-zA-Z0-9+/]{22}==\.[a-zA-Z0-9+/]{39}=$/.test(encrypted)
    ? createHash('sha256').update(encrypted).digest('hex')
    : null;
}
@Injectable()
export class BankService {
  constructor(
    private db: PrismaService,
    private config: ConfigService,
    private passwords: PasswordService,
  ) {}
  async read(userId: string): Promise<BankView> {
    const d = await this.db.doctorProfile.findUniqueOrThrow({
      where: { userId },
      select: { payoutBankLast4: true },
    });
    return { last4: d.payoutBankLast4, ownershipVerified: false };
  }
  async change(userId: string, input: BankInput): Promise<BankView> {
    const key = this.config.get<string>('BANK_ENCRYPTION_KEY');
    if (!key) throw new ServiceUnavailableException('Bank setup required');
    if (!validIban(input.iban)) throw new BadRequestException('Invalid IBAN');
    const u = await this.db.user.findUniqueOrThrow({
      where: { id: userId },
      select: { passwordHash: true },
    });
    if (
      !u.passwordHash ||
      !(await this.passwords.verifyPassword(u.passwordHash, input.currentPassword))
    )
      throw new ForbiddenException('Reauthentication required');
    const encrypted = sealBank(input.iban, userId, key);
    return this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM users WHERE id=${userId}::uuid FOR UPDATE`;
      if (
        !(await tx.user.count({
          where: {
            id: userId,
            passwordHash: u.passwordHash,
            role: 'doctor',
            status: 'active',
            deletedAt: null,
            doctorProfile: { verificationStatus: 'verified' },
          },
        }))
      )
        throw new ForbiddenException();
      await tx.$queryRaw`SELECT user_id FROM doctor_profiles WHERE user_id=${userId}::uuid FOR UPDATE`;
      if (await tx.settlement.count({ where: { doctorId: userId, status: { not: 'paid' } } }))
        throw new ConflictException('Outstanding settlement');
      const last4 = input.iban.slice(-4);
      await tx.doctorProfile.update({
        where: { userId },
        data: { payoutBankLast4: last4, payoutBankIbanEnc: encrypted },
      });
      await event(tx, userId, 'bank_changed', userId);
      return { last4, ownershipVerified: false };
    });
  }
}
