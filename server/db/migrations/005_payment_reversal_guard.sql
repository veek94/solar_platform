-- Keep the append-only ledger internally valid even when a write bypasses the
-- application command. Locking the original receipt serializes reversals of
-- the same payment; the command layer also locks it before calculating balance.
CREATE FUNCTION guard_payment_reversal() RETURNS trigger
  LANGUAGE plpgsql
  SET search_path FROM CURRENT
AS $$
DECLARE
  original payments%ROWTYPE;
  reversed_amount numeric;
BEGIN
  IF NEW.kind <> 'reversal' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO original
  FROM payments
  WHERE id = NEW.reverses_id
  FOR UPDATE;

  IF NOT FOUND OR original.kind <> 'receipt' THEN
    RAISE EXCEPTION 'a reversal must refer to an existing receipt';
  END IF;
  IF original.stage_id IS DISTINCT FROM NEW.stage_id THEN
    RAISE EXCEPTION 'a reversal must use the original receipt stage';
  END IF;
  IF original.method IS DISTINCT FROM NEW.method THEN
    RAISE EXCEPTION 'a reversal must use the original receipt method';
  END IF;

  SELECT coalesce(sum(amount_kobo), 0) INTO reversed_amount
  FROM payments
  WHERE reverses_id = NEW.reverses_id;

  IF reversed_amount + NEW.amount_kobo > original.amount_kobo THEN
    RAISE EXCEPTION 'reversal exceeds the remaining receipt amount';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER payments_reversal_guard
  BEFORE INSERT ON payments
  FOR EACH ROW EXECUTE FUNCTION guard_payment_reversal();

CREATE INDEX payments_reverses_idx ON payments (reverses_id) WHERE reverses_id IS NOT NULL;

ALTER TABLE payments
  ADD CONSTRAINT payments_provider_fee_nonnegative CHECK (provider_fee_kobo >= 0),
  ADD CONSTRAINT payments_sunwise_fee_nonnegative CHECK (sunwise_fee_kobo >= 0),
  ADD CONSTRAINT payments_provider_event_has_provider CHECK (provider_event_id IS NULL OR provider IS NOT NULL);

CREATE TRIGGER payments_truncate_guard
  BEFORE TRUNCATE ON payments
  FOR EACH STATEMENT EXECUTE FUNCTION forbid_mutation();
