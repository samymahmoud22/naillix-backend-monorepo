-- ============================================================================
-- Naillix Backend — Custom PostgreSQL Partial Unique Indexes & Check Constraints
-- ============================================================================

-- 1. Partial Unique Index: Prevent concurrent double-booking / reschedule collisions
--    for active or held doctor appointment slots (ADR-002).
CREATE UNIQUE INDEX "uq_doctor_active_slot"
  ON "consultations" ("doctor_id", "scheduled_at")
  WHERE "status" IN ('pending_payment', 'pending', 'scheduled');

-- 2. Partial Unique Index: Ensure at most one default tokenized card per user.
CREATE UNIQUE INDEX "uq_user_default_payment_method"
  ON "payment_methods" ("user_id")
  WHERE "is_default" = true;

-- 3. Doctor Profile Domain Checks
ALTER TABLE "doctor_profiles"
  ADD CONSTRAINT "chk_doctor_session_duration"
    CHECK ("session_duration_min" IN (15, 30, 45)),
  ADD CONSTRAINT "chk_doctor_fees_non_negative"
    CHECK ("video_fee_egp" >= 0 AND "chat_fee_egp" >= 0 AND "clinic_fee_egp" >= 0),
  ADD CONSTRAINT "chk_doctor_experience_non_negative"
    CHECK ("years_experience" >= 0),
  ADD CONSTRAINT "chk_doctor_rating_bounds"
    CHECK ("rating_avg" >= 0 AND "rating_avg" <= 5 AND "rating_count" >= 0);

-- 4. Doctor Verification Document Size Check (Max 10 MB = 10,485,760 bytes)
ALTER TABLE "doctor_documents"
  ADD CONSTRAINT "chk_doctor_doc_file_size"
    CHECK ("file_size_bytes" > 0 AND "file_size_bytes" <= 10485760);

-- 5. Doctor Availability Day & Time Window Checks
ALTER TABLE "doctor_availability"
  ADD CONSTRAINT "chk_availability_day_of_week"
    CHECK ("day_of_week" BETWEEN 0 AND 6),
  ADD CONSTRAINT "chk_availability_time_range"
    CHECK ("end_time" > "start_time");

-- 6. Nail Scan AI Confidence Check (0..100%)
ALTER TABLE "nail_scans"
  ADD CONSTRAINT "chk_nail_scan_confidence_range"
    CHECK ("ai_confidence" IS NULL OR ("ai_confidence" >= 0 AND "ai_confidence" <= 100));

-- 7. Consultation & Rating Domain Checks
ALTER TABLE "consultations"
  ADD CONSTRAINT "chk_consultation_fee_non_negative"
    CHECK ("fee_egp" >= 0),
  ADD CONSTRAINT "chk_consultation_duration"
    CHECK ("duration_min" IN (15, 30, 45)),
  ADD CONSTRAINT "chk_consultation_distinct_participants"
    CHECK ("patient_id" <> "doctor_id");

ALTER TABLE "consultation_ratings"
  ADD CONSTRAINT "chk_consultation_rating_range"
    CHECK ("rating" BETWEEN 1 AND 5);

-- 8. Conversation Distinct Participants Check
ALTER TABLE "conversations"
  ADD CONSTRAINT "chk_conversation_distinct_participants"
    CHECK ("patient_id" <> "doctor_id");

-- 9. Payment Methods, Plans, Subscriptions, Payments & Settlements Checks
ALTER TABLE "payment_methods"
  ADD CONSTRAINT "chk_payment_method_expiry_month"
    CHECK ("expiry_month" BETWEEN 1 AND 12);

ALTER TABLE "plans"
  ADD CONSTRAINT "chk_plan_price_non_negative"
    CHECK ("price_egp" >= 0);

ALTER TABLE "subscriptions"
  ADD CONSTRAINT "chk_subscription_period_order"
    CHECK ("current_period_end" > "current_period_start");

ALTER TABLE "payments"
  ADD CONSTRAINT "chk_payment_amounts_valid"
    CHECK (
      "amount_egp" >= 0
      AND "platform_fee_egp" >= 0
      AND "refunded_amount_egp" >= 0
      AND "refunded_amount_egp" <= "amount_egp"
    );

ALTER TABLE "settlements"
  ADD CONSTRAINT "chk_settlement_totals_and_period"
    CHECK (
      "total_egp" >= 0
      AND "consultations_count" >= 0
      AND "period_end" >= "period_start"
    );
