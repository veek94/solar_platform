-- Preserve installer-facing IDs while mapping legacy workspace records to
-- canonical UUIDs in the normalized relational model. This is additive so the
-- encrypted workspace snapshot remains available during staged backfill.
create table legacy_entity_ids (
  installer_id uuid not null references installers(id) on delete cascade,
  entity text not null check (entity in ('customer', 'project', 'catalog_item', 'quote', 'invoice')),
  legacy_id text not null check (char_length(legacy_id) between 1 and 200),
  canonical_id uuid not null default gen_random_uuid(),
  created_at timestamptz not null default now(),
  primary key (installer_id, entity, legacy_id),
  unique (installer_id, entity, canonical_id)
);

create index legacy_entity_ids_lookup_idx on legacy_entity_ids (entity, legacy_id);
