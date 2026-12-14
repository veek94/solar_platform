-- Preserve installer identity and business details when the encrypted
-- workspace snapshot is projected into normalized tables. Sensitive contact
-- values use the same AES-256-GCM field envelope as customer contacts.
ALTER TABLE installers
  ADD COLUMN installer_name text,
  ADD COLUMN business_phone_enc bytea,
  ADD COLUMN business_address_enc bytea,
  ADD COLUMN service_area text;

ALTER TABLE invoices
  ADD COLUMN supersedes_id uuid REFERENCES invoices(id);

-- Legacy invoices may have no generated transfer reference. Keep those absent
-- instead of inventing a code that could be mistaken for a payment reference.
ALTER TABLE invoice_stages ALTER COLUMN reference_code DROP NOT NULL;

CREATE INDEX invoices_supersedes_idx ON invoices (supersedes_id) WHERE supersedes_id IS NOT NULL;
