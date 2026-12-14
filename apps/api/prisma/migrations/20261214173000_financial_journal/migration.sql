BEGIN;
ALTER TYPE "SettlementStatus" ADD VALUE 'approved' BEFORE 'pending';
ALTER TYPE "SettlementStatus" ADD VALUE 'processing' BEFORE 'pending';
ALTER TYPE "SettlementStatus" ADD VALUE 'review' BEFORE 'pending';
ALTER TABLE settlements ADD COLUMN batch_key varchar(60) UNIQUE,
  ADD COLUMN bank_ref char(64), ADD COLUMN gross numeric(12,2),
  ADD COLUMN commission numeric(12,2), ADD COLUMN cutoff_at timestamptz,
  ADD CONSTRAINT settlement_net CHECK (batch_key IS NULL OR
    (gross IS NOT NULL AND commission IS NOT NULL AND cutoff_at IS NOT NULL AND bank_ref IS NOT NULL
     AND commission>=0 AND gross=total_egp+commission AND total_egp>0 AND consultations_count>0));
CREATE TYPE "FinanceKind" AS ENUM ('capture','earning','commission','refund','allocation','reserve','reversal','payout','correction');
CREATE TABLE finance_entries (
  id uuid PRIMARY KEY, key varchar(160) NOT NULL UNIQUE, kind "FinanceKind" NOT NULL,
  doctor_id uuid NOT NULL, payment_id uuid NOT NULL, consultation_id uuid NOT NULL,
  visit_type "ConsultationType" NOT NULL, reference varchar(40) NOT NULL, settlement_id uuid,
  amount numeric(12,2) NOT NULL, currency char(3) NOT NULL DEFAULT 'EGP' CHECK(currency='EGP'),
  rate_bps integer CHECK(rate_bps BETWEEN 0 AND 10000), policy varchar(80), actor_id uuid,
  reverses_id uuid UNIQUE REFERENCES finance_entries(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  at timestamptz NOT NULL DEFAULT now(),
  CHECK((kind='correction')=(reverses_id IS NOT NULL)),
  CHECK((kind IN ('allocation','reserve','reversal','payout'))=(settlement_id IS NOT NULL)),
  CHECK((kind='commission' AND amount<=0 AND rate_bps IS NOT NULL AND policy IS NOT NULL)
    OR (kind='correction' AND actor_id IS NOT NULL)
    OR (kind IN ('refund','reversal') AND amount<0)
    OR (kind IN ('capture','earning','allocation','reserve','payout') AND amount>0))
);
CREATE UNIQUE INDEX one_earning ON finance_entries(consultation_id) WHERE kind='earning';
CREATE UNIQUE INDEX unique_financial_fact ON finance_entries(payment_id,kind)
  WHERE kind IN ('capture','earning','commission','allocation','payout');
CREATE INDEX finance_entries_doctor_id_at_idx ON finance_entries(doctor_id,at);
CREATE INDEX finance_entries_payment_id_kind_idx ON finance_entries(payment_id,kind);
CREATE INDEX finance_entries_settlement_id_idx ON finance_entries(settlement_id);
ALTER TABLE settlement_items ADD COLUMN earning_id uuid UNIQUE REFERENCES finance_entries(id) ON DELETE RESTRICT ON UPDATE CASCADE;
CREATE TABLE payout_attempts (
  id uuid PRIMARY KEY, settlement_id uuid NOT NULL REFERENCES settlements(id) ON DELETE RESTRICT ON UPDATE CASCADE,
  number integer NOT NULL CHECK(number>0), status varchar(16) NOT NULL DEFAULT 'processing',
  confirmation varchar(100) UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE(settlement_id,number), CHECK(status IN ('processing','failed','paid')),
  CHECK((status='paid')=(confirmation IS NOT NULL))
);
CREATE UNIQUE INDEX single_unresolved_transfer ON payout_attempts(settlement_id) WHERE status<>'failed';
CREATE TABLE settlement_issues (
 id uuid PRIMARY KEY, source_id uuid NOT NULL, reason varchar(70) NOT NULL,
 created_at timestamptz NOT NULL DEFAULT now(), UNIQUE(source_id,reason)
);
-- Validate source identity on append. Journal snapshots outlive the operational source.
CREATE FUNCTION protect_financial_entry() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Financial journal is append only'; END IF;
 IF NOT EXISTS (SELECT 1 FROM payments p JOIN consultations c ON c.id=p.entity_id
   WHERE p.id=NEW.payment_id AND c.id=NEW.consultation_id AND c.doctor_id=NEW.doctor_id
   AND c.type=NEW.visit_type AND c.patient_id=p.user_id AND p.reference_code=NEW.reference
   AND p.entity_type='consultation' AND p.verified_at IS NOT NULL AND p.provider_txn_id IS NOT NULL
   AND (NEW.kind NOT IN ('earning','capture') OR NEW.amount=p.amount_egp)) THEN
   RAISE EXCEPTION 'Invalid journal source';
 END IF;
 IF NEW.kind='correction' AND NOT EXISTS(SELECT 1 FROM finance_entries e WHERE e.id=NEW.reverses_id
   AND e.payment_id=NEW.payment_id AND e.amount=-NEW.amount AND e.kind IN ('earning','commission')) THEN
   RAISE EXCEPTION 'Invalid correction';
 END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER immutable_journal BEFORE INSERT OR UPDATE OR DELETE ON finance_entries
FOR EACH ROW EXECUTE FUNCTION protect_financial_entry();
COMMIT;
