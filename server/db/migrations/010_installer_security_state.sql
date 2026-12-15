-- Preserve installer account security and identity-review state before the
-- normalized store becomes eligible for a production cutover. Document and
-- message payloads remain encrypted with field-key envelopes at rest.
ALTER TABLE installers
  ADD COLUMN version integer NOT NULL DEFAULT 1 CHECK (version > 0),
  ADD COLUMN first_quote_reached_customer_at timestamptz;

CREATE TABLE installer_account_state (
  installer_id uuid PRIMARY KEY REFERENCES installers(id) ON DELETE CASCADE,
  password_reset_hash bytea CHECK (password_reset_hash IS NULL OR octet_length(password_reset_hash) = 32),
  password_reset_expires_at timestamptz,
  contact_challenges_enc bytea,
  whatsapp_consent_enc bytea,
  whatsapp_inbox_enc bytea,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((password_reset_hash IS NULL) = (password_reset_expires_at IS NULL))
);

CREATE TABLE installer_identity_submissions (
  installer_id uuid PRIMARY KEY REFERENCES installers(id) ON DELETE CASCADE,
  status text NOT NULL CHECK (status IN ('Pending verification', 'Verified', 'Needs changes')),
  document_type text NOT NULL,
  submitted_at timestamptz NOT NULL,
  expires_at timestamptz,
  reviewed_at timestamptz,
  review_metadata_enc bytea NOT NULL,
  documents_enc bytea NOT NULL
);
CREATE INDEX installer_identity_expiry_idx ON installer_identity_submissions (expires_at)
  WHERE expires_at IS NOT NULL;
