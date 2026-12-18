-- T27 pricing imports retain the effective date and a timestamped installer
-- consent. Historical prices before consent are never used in aggregates.
ALTER TABLE price_history
  ADD COLUMN valid_from date,
  ADD COLUMN installer_id uuid;

UPDATE price_history h
SET installer_id = c.installer_id
FROM catalog_items c
WHERE c.id = h.catalog_item_id;

ALTER TABLE price_history
  ALTER COLUMN installer_id SET NOT NULL,
  ADD CONSTRAINT price_history_installer_id_fkey FOREIGN KEY (installer_id) REFERENCES installers(id);

-- Keep the tenant and product key on history if an inventory item is removed.
ALTER TABLE price_history
  ALTER COLUMN catalog_item_id DROP NOT NULL;

ALTER TABLE price_history
  DROP CONSTRAINT IF EXISTS price_history_catalog_item_id_fkey;

ALTER TABLE price_history
  ADD CONSTRAINT price_history_catalog_item_id_fkey
  FOREIGN KEY (catalog_item_id) REFERENCES catalog_items(id) ON DELETE SET NULL;

CREATE INDEX price_history_installer_key_time_idx
  ON price_history (installer_id, product_key, recorded_at);

ALTER TABLE installers
  ADD COLUMN data_use_consent_at timestamptz;
