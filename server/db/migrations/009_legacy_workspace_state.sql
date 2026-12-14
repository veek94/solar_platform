-- Preserve the workspace state that surrounds surveys, quotations and invoices.
ALTER TABLE projects
  ADD COLUMN survey_mode text NOT NULL DEFAULT 'detailed' CHECK (survey_mode IN ('detailed','aggregate')),
  ADD COLUMN backup_hours numeric(5,2),
  ADD COLUMN design_params jsonb,
  ADD COLUMN installation_progress jsonb,
  ADD COLUMN customer_request jsonb,
  ADD COLUMN catalog_sizing_plan jsonb,
  ADD COLUMN electrical_review jsonb,
  ADD COLUMN quote_sizing_warnings jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN quote_validity text,
  ADD COLUMN offline_sync jsonb;

ALTER TABLE quote_versions
  ADD COLUMN budget_options jsonb NOT NULL DEFAULT '[]',
  ADD COLUMN validity text;

ALTER TABLE messages
  ADD COLUMN invoice_id uuid REFERENCES invoices(id);

CREATE TABLE installer_preferences (
  installer_id uuid PRIMARY KEY REFERENCES installers(id) ON DELETE CASCADE,
  custom_categories jsonb NOT NULL DEFAULT '[]',
  quote_defaults jsonb NOT NULL DEFAULT '[]',
  sizing_params jsonb,
  sizing_params_version text
);

CREATE TABLE copilot_state (
  installer_id uuid PRIMARY KEY REFERENCES installers(id) ON DELETE CASCADE,
  consent_version text NOT NULL,
  consented_at timestamptz,
  messages_enc bytea NOT NULL
);

CREATE TABLE project_journal_entries (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  stage text NOT NULL,
  note_enc bytea NOT NULL,
  include_in_portfolio boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL
);
CREATE INDEX project_journal_entries_project_idx ON project_journal_entries (project_id, created_at);

ALTER TABLE project_photos
  ADD COLUMN journal_entry_id uuid REFERENCES project_journal_entries(id) ON DELETE CASCADE,
  ADD COLUMN name_enc bytea,
  ADD COLUMN content_type text;

-- Photos are encrypted at rest in this store. The same table is used by the
-- application media adapter and is copied in the same transaction as metadata.
CREATE TABLE IF NOT EXISTS sunwise_project_media (
  id uuid PRIMARY KEY,
  installer_id uuid NOT NULL,
  project_id text NOT NULL,
  payload text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS sunwise_project_media_owner_idx ON sunwise_project_media (installer_id, project_id);

ALTER TABLE legacy_entity_ids
  DROP CONSTRAINT legacy_entity_ids_entity_check;
ALTER TABLE legacy_entity_ids
  ADD CONSTRAINT legacy_entity_ids_entity_check
  CHECK (entity IN (
    'customer', 'project', 'catalog_item', 'quote', 'quote_version',
    'invoice', 'invoice_stage', 'payment', 'message', 'notice',
    'customer_link', 'design', 'journal_entry', 'project_photo'
  ));

CREATE OR REPLACE FUNCTION quote_version_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN RAISE EXCEPTION 'quote_versions are immutable'; END IF;
  IF OLD.accepted_at IS NOT NULL THEN RAISE EXCEPTION 'accepted quote version is immutable'; END IF;
  IF (NEW.quote_id, NEW.version, NEW.supersedes_id, NEW.design_id, NEW.sizing_version, NEW.assumptions,
      NEW.subtotal_kobo, NEW.total_kobo, NEW.cost_total_kobo, NEW.budget_options, NEW.validity)
     IS DISTINCT FROM
     (OLD.quote_id, OLD.version, OLD.supersedes_id, OLD.design_id, OLD.sizing_version, OLD.assumptions,
      OLD.subtotal_kobo, OLD.total_kobo, OLD.cost_total_kobo, OLD.budget_options, OLD.validity)
  THEN RAISE EXCEPTION 'quote version content is immutable; create a new version'; END IF;
  IF OLD.sent_at IS NOT NULL AND NEW.sent_at IS DISTINCT FROM OLD.sent_at THEN RAISE EXCEPTION 'sent_at is set once'; END IF;
  RETURN NEW;
END $$;
