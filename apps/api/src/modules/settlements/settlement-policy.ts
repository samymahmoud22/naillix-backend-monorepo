import { Temporal } from '@js-temporal/polyfill';
import { ConflictException, ForbiddenException, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SettlementStatus } from '@prisma/client';
import type { AuthenticatedUser } from '../../common/interfaces/authenticated-user.interface';
import {
  AuthorizationPolicyService,
  PermissionAction,
} from '../../common/policies/authorization-policy.service';
export type Actor = AuthenticatedUser;
export type Access = 'REVIEWERS' | 'APPROVERS' | 'OPERATORS';
@Injectable()
export class FinancePermissions {
  constructor(
    private auth: AuthorizationPolicyService,
    private cfg: ConfigService,
  ) {}
  require(actor: Actor, access: Access): void {
    this.auth.assertPermission(actor, PermissionAction.ADMIN_MANAGE_PLATFORM);
    const ids = this.cfg
      .get<string>('SETTLEMENT_' + access)
      ?.split(',')
      .map((s) => s.trim());
    if (actor.role !== 'admin' || actor.status !== 'active' || !ids?.includes(actor.id))
      throw new ForbiddenException('Financial permission required');
  }
}
export function transition(from: SettlementStatus, to: SettlementStatus): void {
  const allowed: Record<SettlementStatus, SettlementStatus[]> = {
    pending: ['approved', 'review'],
    approved: ['processing', 'review'],
    processing: ['paid', 'failed'],
    failed: ['retrying', 'review'],
    retrying: ['paid', 'failed'],
    paid: [],
    review: [],
  };
  if (!allowed[from].includes(to)) throw new ConflictException('Invalid settlement transition');
}
export function cycle(
  now: Date,
  zone: string,
  time: string,
): { cutoff: Date; day: Date; retry: Date; next: Date } {
  const local = Temporal.Instant.fromEpochMilliseconds(+now).toZonedDateTimeISO(zone);
  const at = (d: Temporal.PlainDate): Date =>
    new Date(d.toZonedDateTime({ timeZone: zone, plainTime: time }).epochMilliseconds);
  let date = local.toPlainDate().subtract({ days: (local.dayOfWeek + 5) % 7 });
  if (at(date) > now) date = date.subtract({ weeks: 1 });
  return {
    cutoff: at(date),
    day: new Date(date.toString()),
    retry: at(date.add({ days: 1 })),
    next: at(date.add({ weeks: 1 })),
  };
}
