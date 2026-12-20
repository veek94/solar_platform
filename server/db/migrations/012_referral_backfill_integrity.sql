ALTER TABLE referrals
  ADD COLUMN created_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE referrals
  ADD CONSTRAINT referrals_not_self CHECK (referrer_id <> referred_id);

CREATE INDEX referrals_referrer_created_idx ON referrals (referrer_id, created_at DESC);
