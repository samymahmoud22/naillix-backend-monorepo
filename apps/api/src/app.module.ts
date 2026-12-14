import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { validateEnv } from './common/config/env.validation';
import { ActiveSubscriptionGuard } from './common/guards/active-subscription.guard';
import { AuthRateLimitGuard } from './common/guards/auth-rate-limit.guard';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';
import { VerifiedDoctorGuard } from './common/guards/verified-doctor.guard';
import { AppLoggerModule } from './common/logger/logger.module';
import { MailModule } from './common/mail/mail.module';
import { AuthorizationPolicyModule } from './common/policies/authorization-policy.module';
import { PrismaModule } from './common/prisma/prisma.module';
import { RedisModule } from './common/redis/redis.module';
import { StorageModule } from './common/storage/storage.module';
import { ChatModule } from './modules/chat/chat.module';
import { AdminModule } from './modules/admin/admin.module';
import { AdminPermissionsGuard } from './modules/admin/admin-permissions';
import { RecentMfaGuard } from './modules/admin/recent-mfa.guard';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { SettlementsModule } from './modules/settlements/settlements.module';
import { SubscriptionsModule } from './modules/subscriptions/subscriptions.module';
import { PaymentsModule } from './modules/payments/payments.module';
import { AuthModule } from './modules/auth/auth.module';
import { AppointmentsModule } from './modules/appointments/appointments.module';
import { ConsultationsModule } from './modules/consultations/consultations.module';
import { DoctorsModule } from './modules/doctors/doctors.module';
import { HealthModule } from './modules/health/health.module';
import { PatientsModule } from './modules/patients/patients.module';
import { ScansModule } from './modules/scans/scans.module';
import { UsersModule } from './modules/users/users.module';
import { DoctorVerificationModule } from './modules/verification/verification.module';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      envFilePath: ['.env', '../../.env'],
      validate: validateEnv,
    }),
    AppLoggerModule,
    PrismaModule,
    RedisModule,
    StorageModule,
    MailModule,
    AuthorizationPolicyModule,
    AuthModule,
    UsersModule,
    PatientsModule,
    ScansModule,
    AppointmentsModule,
    ConsultationsModule,
    ChatModule,
    PaymentsModule,
    SubscriptionsModule,
    SettlementsModule,
    NotificationsModule,
    AdminModule,
    DoctorVerificationModule,
    DoctorsModule,
    HealthModule,
  ],
  providers: [
    {
      provide: APP_GUARD,
      useClass: AuthRateLimitGuard,
    },
    {
      provide: APP_GUARD,
      useClass: JwtAuthGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RolesGuard,
    },
    {
      provide: APP_GUARD,
      useClass: AdminPermissionsGuard,
    },
    {
      provide: APP_GUARD,
      useClass: RecentMfaGuard,
    },
    {
      provide: APP_GUARD,
      useClass: VerifiedDoctorGuard,
    },
    {
      provide: APP_GUARD,
      useClass: ActiveSubscriptionGuard,
    },
  ],
})
export class AppModule {}
