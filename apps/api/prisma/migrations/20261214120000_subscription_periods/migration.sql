BEGIN;
ALTER TABLE payments
  ADD COLUMN subscription_plan_id uuid REFERENCES plans(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN subscription_code varchar(50),
  ADD COLUMN billing_interval "PlanBillingInterval",
  ADD COLUMN renews_id uuid REFERENCES subscriptions(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN checkout_expires_at timestamptz,
  ADD CONSTRAINT payment_plan_snapshot CHECK (subscription_plan_id IS NULL OR
    (entity_type='subscription' AND subscription_code IS NOT NULL AND billing_interval IS NOT NULL
      AND billing_interval IN ('monthly','yearly') AND checkout_expires_at IS NOT NULL AND amount_egp>0));
ALTER TABLE subscriptions
  ADD COLUMN payment_id uuid REFERENCES payments(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD COLUMN cancellation_reason varchar(40);
CREATE UNIQUE INDEX subscriptions_payment_id_key ON subscriptions(payment_id);
CREATE UNIQUE INDEX payment_open_plan ON payments(user_id)
  WHERE subscription_plan_id IS NOT NULL AND status IN ('pending','processing');
CREATE UNIQUE INDEX payment_applied_renewal ON payments(renews_id) WHERE verified_at IS NOT NULL AND renews_id IS NOT NULL;
COMMIT;
