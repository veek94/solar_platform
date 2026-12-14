-- Record atomic per-installer relational backfills so retries can safely skip
-- an identical snapshot and refuse an unreviewed source change.
CREATE TABLE legacy_backfills (
  installer_id uuid PRIMARY KEY REFERENCES installers(id) ON DELETE CASCADE,
  source_sha256 bytea NOT NULL CHECK (octet_length(source_sha256) = 32),
  entity_counts jsonb NOT NULL,
  completed_at timestamptz NOT NULL DEFAULT now()
);
