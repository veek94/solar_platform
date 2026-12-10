-- 002_growth.sql
create table leads (
  id uuid primary key default gen_random_uuid(),
  city text not null, state_code text not null,
  contact_enc bytea not null,                       -- name and phone, encrypted
  summary jsonb not null,                           -- calculator output and appliance categories, no personal data
  consent_to_share boolean not null check (consent_to_share),
  status text not null default 'new' check (status in ('new','waitlist','offered','accepted','expired','closed')),
  created_at timestamptz not null default now()
);
alter table projects add constraint projects_lead_fk foreign key (lead_id) references leads(id);

create table lead_offers (
  id uuid primary key default gen_random_uuid(),
  lead_id uuid not null references leads(id), installer_id uuid not null references installers(id),
  offered_at timestamptz not null default now(), expires_at timestamptz not null,
  responded_at timestamptz, outcome text check (outcome in ('accepted','declined','expired')),
  unique (lead_id, installer_id)
);

create table ratings (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null unique references projects(id),
  installer_id uuid not null references installers(id),
  stars smallint not null check (stars between 1 and 5), comment text,
  created_at timestamptz not null default now()
);

create table as_built (                              -- sizing versus what was actually installed
  project_id uuid primary key references projects(id),
  inverter_item_id uuid references catalog_items(id), battery_item_id uuid references catalog_items(id),
  battery_modules int, panel_item_id uuid references catalog_items(id), panel_count int,
  installed_on date, followup_30d_ok boolean, followup_notes text
);

create table project_photos (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references projects(id), object_key text not null,
  public boolean not null default false,               -- only shown on the public profile when true AND the installer opted in
  created_at timestamptz not null default now()
);

create table referrals (
  id uuid primary key default gen_random_uuid(),
  referrer_id uuid not null references installers(id), referred_id uuid not null unique references installers(id),
  credited_at timestamptz                              -- free month credited when the referred installer sends a first quote
);
