-- Phase 14: Additive, non-destructive notifications, device registrations, delivery tracking & event deduplication

-- CreateEnum
CREATE TYPE "NotificationCategory" AS ENUM ('appointment', 'consultation', 'chat', 'ai_scan', 'payment', 'subscription', 'settlement', 'verification', 'security', 'admin');

-- CreateEnum
CREATE TYPE "NotificationChannel" AS ENUM ('in_app', 'push', 'email', 'realtime');

-- CreateEnum
CREATE TYPE "NotificationDeliveryStatus" AS ENUM ('pending', 'sent', 'delivered', 'failed', 'dead_letter', 'skipped');

-- CreateEnum
CREATE TYPE "DevicePlatform" AS ENUM ('android', 'ios', 'web');

-- AlterTable
ALTER TABLE "notification_preferences"
ADD COLUMN "email_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "in_app_enabled" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "push_enabled" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "notifications"
ADD COLUMN "category" "NotificationCategory" NOT NULL DEFAULT 'security',
ADD COLUMN "dedup_key" VARCHAR(180),
ADD COLUMN "deep_link" VARCHAR(200),
ADD COLUMN "event_id" UUID,
ADD COLUMN "locale" "LocaleCode" NOT NULL DEFAULT 'en',
ADD COLUMN "read_at" TIMESTAMPTZ(6),
ADD COLUMN "resource_id" UUID,
ADD COLUMN "resource_type" VARCHAR(50),
ADD COLUMN "template_key" VARCHAR(80),
ALTER COLUMN "type" SET DATA TYPE VARCHAR(60);

-- CreateTable
CREATE TABLE "device_registrations" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "session_id" UUID,
    "token_hash" CHAR(64) NOT NULL,
    "token_encrypted" TEXT NOT NULL,
    "token_preview" VARCHAR(24) NOT NULL,
    "platform" "DevicePlatform" NOT NULL,
    "device_label" VARCHAR(120),
    "is_active" BOOLEAN NOT NULL DEFAULT true,
    "last_seen_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMPTZ(6),
    "invalidated_reason" VARCHAR(80),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "device_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_deliveries" (
    "id" UUID NOT NULL,
    "notification_id" UUID NOT NULL,
    "channel" "NotificationChannel" NOT NULL,
    "device_id" UUID,
    "dedup_key" VARCHAR(220) NOT NULL,
    "status" "NotificationDeliveryStatus" NOT NULL DEFAULT 'pending',
    "attempts" SMALLINT NOT NULL DEFAULT 0,
    "provider_message_id" VARCHAR(200),
    "error_code" VARCHAR(80),
    "error_message" VARCHAR(240),
    "retryable" BOOLEAN NOT NULL DEFAULT false,
    "last_attempt_at" TIMESTAMPTZ(6),
    "delivered_at" TIMESTAMPTZ(6),
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMPTZ(6) NOT NULL,

    CONSTRAINT "notification_deliveries_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "processed_domain_events" (
    "event_key" VARCHAR(160) NOT NULL,
    "source" VARCHAR(30) NOT NULL,
    "action" VARCHAR(80) NOT NULL,
    "status" VARCHAR(24) NOT NULL DEFAULT 'processed',
    "processed_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "processed_domain_events_pkey" PRIMARY KEY ("event_key")
);

-- CreateIndex
CREATE UNIQUE INDEX "device_registrations_token_hash_key" ON "device_registrations"("token_hash");
CREATE INDEX "device_registrations_user_id_is_active_idx" ON "device_registrations"("user_id", "is_active");
CREATE INDEX "device_registrations_session_id_is_active_idx" ON "device_registrations"("session_id", "is_active");

-- CreateIndex
CREATE UNIQUE INDEX "notification_deliveries_dedup_key_key" ON "notification_deliveries"("dedup_key");
CREATE INDEX "notification_deliveries_notification_id_channel_idx" ON "notification_deliveries"("notification_id", "channel");
CREATE INDEX "notification_deliveries_status_retryable_updated_at_idx" ON "notification_deliveries"("status", "retryable", "updated_at");

-- CreateIndex
CREATE INDEX "processed_domain_events_source_processed_at_idx" ON "processed_domain_events"("source", "processed_at");

-- CreateIndex
CREATE INDEX "notifications_user_id_created_at_id_idx" ON "notifications"("user_id", "created_at" DESC, "id" DESC);
CREATE INDEX "notifications_user_id_category_created_at_idx" ON "notifications"("user_id", "category", "created_at" DESC);
CREATE INDEX "notifications_event_id_idx" ON "notifications"("event_id");
CREATE UNIQUE INDEX "notifications_user_id_dedup_key_key" ON "notifications"("user_id", "dedup_key");

-- AddForeignKey
ALTER TABLE "device_registrations" ADD CONSTRAINT "device_registrations_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_notification_id_fkey" FOREIGN KEY ("notification_id") REFERENCES "notifications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "notification_deliveries" ADD CONSTRAINT "notification_deliveries_device_id_fkey" FOREIGN KEY ("device_id") REFERENCES "device_registrations"("id") ON DELETE SET NULL ON UPDATE CASCADE;
