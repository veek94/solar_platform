-- Include normalized financial children in the deterministic legacy-ID map.
-- Existing mappings remain unchanged; newly derived IDs are scoped per installer.
ALTER TABLE legacy_entity_ids
  DROP CONSTRAINT legacy_entity_ids_entity_check;

ALTER TABLE legacy_entity_ids
  ADD CONSTRAINT legacy_entity_ids_entity_check
  CHECK (entity IN (
    'customer', 'project', 'catalog_item', 'quote', 'quote_version',
    'invoice', 'invoice_stage', 'payment'
  ));
